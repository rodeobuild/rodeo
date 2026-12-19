// Checks stage.wasm (the Rust in ../rust/src/gang_shapes.rs, module 29, op 2901) against gangingShapes.ts's twoFerTs, on
// seeded made-up inputs: two to six devices (some in one column, some level with the label, some crossing it), the label
// on and off, a single value, two values (circuit, dimmer and channel), square, arc and bezier corners, containers, text
// heights and corner sizes from the tool's ranges, and bad inputs (a device alone, a blank value, a text height of 0,
// NaN, a device given twice, a stack with no label, which the TypeScript throws on). Compares the routed export with the
// TypeScript body the same to the bit (messages and throws included), and counts the module's answers (a call the module
// hands back is not an answer). Then times the TypeScript against the module for a typical object.
// Run from web/:
//   npx tsx packages/stage/src/gangingWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { twoFer, twoFerTs, type Gang, type GangBy, type GangCorner } from "./gangingShapes.ts";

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

// the ones the module answered (not handed back to the TypeScript)
const answers = new Map<number, number>();
const realCall = wasm.call.bind(wasm);
(wasm as unknown as { call: unknown }).call = (op: number, args: unknown[]) => {
  const out = realCall(op, args as never);
  if (out !== NO_WASM) answers.set(op, (answers.get(op) ?? 0) + 1);
  return out;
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

/** What a call gives: the drawing or the message, or the error it throws. */
function outcome(f: () => unknown): unknown {
  try {
    return f();
  } catch (e) {
    return { threw: (e as Error).message };
  }
}

const rnd = prng(0x2901);
const chance = (p: number): boolean => rnd() < p;
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const CORNERS: GangCorner[] = ["square", "arc", "bezier"];
const BYS: GangBy[] = ["channel", "dimmer", "circuit", "dimmerChannel"];
const VALUES = ["12", "A1", "3, 14", "Spot 4, 22", "", "  7 ", "L, 9, 8", "Front Wash, 101", "Ünïcode, 5"];

/** Devices and a label: mostly spread about the label, sometimes in one column, sometimes level with the label. */
function layoutOf(valid: boolean): { devices: Pt[]; label: Pt } {
  const n = valid ? 2 + Math.floor(rnd() * 5) : pick([1, 2, 3]);
  const label = { x: rnd() * 4000 - 2000, y: rnd() * 4000 - 2000 };
  const column = chance(0.12);
  const x0 = rnd() * 4000 - 2000;
  const devices: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const x = column ? x0 : chance(0.15) ? label.x + (rnd() - 0.5) * 60 : rnd() * 6000 - 3000;
    const y = chance(0.1) ? label.y : rnd() * 6000 - 3000;
    devices.push({ x, y });
  }
  if (!valid && chance(0.3)) devices[0] = { x: NaN, y: 0 };
  return { devices, label };
}

function gangOf(valid: boolean): Gang {
  const showLabel = valid ? !chance(0.1) : chance(0.5);
  const text = valid ? pick(VALUES.filter((v) => v.trim() !== "")) : pick(["", " ", ...VALUES]);
  return {
    corner: pick(CORNERS),
    by: pick(BYS),
    value: text,
    showLabel,
    container: chance(0.4),
    textHeight: valid ? 1 + rnd() * 30 : pick([0, -2, NaN, 3]),
    cornerSize: valid ? rnd() * 40 : pick([0, -5, 50, NaN]),
  };
}

let valid = 0;
let nonEmpty = 0;
let messages = 0;
let handed = 0;
let threw = 0;
const seen = new Map<string, number>();
const CASES = 2000;
for (let c = 0; c < CASES; c++) {
  const isValid = chance(0.9);
  const { devices, label } = layoutOf(isValid);
  const g = gangOf(isValid);
  // a device given twice (the same object) goes to the TypeScript
  const dup = !isValid && chance(0.3) && devices.length >= 2;
  const list = dup ? [devices[0]!, devices[0]!, ...devices.slice(1)] : devices;
  const before = answers.get(2901) ?? 0;
  const ts = outcome(() => twoFerTs(list, label, g));
  const routed = outcome(() => twoFer(list, label, g));
  const answered = (answers.get(2901) ?? 0) - before;
  if (!same(routed, ts)) check(false, `case ${c} (${g.corner}, container ${g.container}) differs: ${JSON.stringify(ts).slice(0, 200)}`);
  if (typeof ts === "object" && ts !== null && "threw" in ts) {
    threw++;
    continue;
  }
  if (typeof ts === "string") {
    messages++;
    seen.set(ts, (seen.get(ts) ?? 0) + 1);
    continue;
  }
  if (answered === 0) {
    handed++;
    continue;
  }
  valid++;
  const d = ts as { lines: Pt[][]; circles: unknown[]; texts: unknown[] };
  if (d.lines.length + d.circles.length + d.texts.length > 0) nonEmpty++;
}
check(valid >= 1000, `at least 1,000 valid compared (${valid})`);
console.log(`valid compared ${valid.toLocaleString("en")} (non-empty ${nonEmpty.toLocaleString("en")}), messages ${messages}, handed to the TypeScript ${handed}, TypeScript threw ${threw}, of ${CASES}`);
console.log(`messages: ${[...seen].map(([t, n]) => `${n} x "${t.slice(0, 40)}"`).join("; ")}`);

// named cases: a stack with no label (the TypeScript throws), two devices level with the label, a container on a bezier
const gang: Gang = { corner: "bezier", by: "circuit", value: "A1, 12", showLabel: true, container: true, textHeight: 4, cornerSize: 12 };
const named: [string, Pt[], Pt, Gang][] = [
  ["a column with the label off", [{ x: 5, y: 0 }, { x: 5, y: 900 }], { x: 0, y: 300 }, { ...gang, showLabel: false }],
  ["two devices level with the label", [{ x: -800, y: 300 }, { x: 800, y: 300 }], { x: 0, y: 300 }, gang],
  ["three devices, arc corners", [{ x: -800, y: -200 }, { x: 0, y: 900 }, { x: 900, y: 100 }], { x: 40, y: 300 }, { ...gang, corner: "arc", container: false }],
  ["square corners, a long label", [{ x: -800, y: -200 }, { x: 900, y: 100 }], { x: 40, y: 300 }, { ...gang, corner: "square", value: "Front Wash, 101", container: false }],
  ["a label past both outer devices", [{ x: -100, y: 0 }, { x: 100, y: 0 }], { x: 3000, y: 300 }, { ...gang, corner: "arc", container: false }],
  ["a corner size past the room", [{ x: -100, y: 0 }, { x: 100, y: 500 }], { x: 0, y: 300 }, { ...gang, corner: "arc", cornerSize: 900 }],
];
for (const [name, p, label, g] of named) {
  const ts = outcome(() => twoFerTs(p, label, g));
  const routed = outcome(() => twoFer(p, label, g));
  check(same(routed, ts), `named case "${name}" differs`);
  console.log(`named "${name}": ${typeof ts === "string" ? ts.slice(0, 60) : typeof ts === "object" && ts !== null && "threw" in ts ? `threw ${String((ts as { threw: string }).threw).slice(0, 60)}` : "drawing"}`);
}

// time the TypeScript against the module for a typical object: three devices, a two-value label in a container
const typical: Pt[] = [{ x: -1200, y: -600 }, { x: 0, y: 1400 }, { x: 1500, y: -300 }];
const tLabel: Pt = { x: 200, y: 200 };
const tGang: Gang = { corner: "arc", by: "dimmerChannel", value: "14, 22", showLabel: true, container: true, textHeight: 300, cornerSize: 400 };
{
  const reps = 4000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) twoFerTs(typical, tLabel, tGang);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) twoFer(typical, tLabel, tGang);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing a three-device two-fer (${reps} calls): TypeScript ${tsUs.toFixed(2)} us, module ${wasmUs.toFixed(2)} us`);
  }
}

console.log(failures === 0 ? "gangingWasm.check: all passed" : `gangingWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
