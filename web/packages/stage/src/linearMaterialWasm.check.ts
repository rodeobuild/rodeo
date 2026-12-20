// Checks stage.wasm (the Rust in ../rust/src/linear_material.rs, module 28, op 2801) against linearMaterialTs in
// linearMaterialShapes.ts, on seeded made-up inputs: open and closed paths (with repeated points, one- and two-point
// paths), every material type and closure, offsets either way, stipple, plies, slashes, gravel, corrugated decks with
// and without a fill, and bad numbers (handed to the TypeScript). Compares the routed export with the TypeScript body
// the same to the bit (messages included), and counts the module's answers (a call the module hands back is not an
// answer). Then times the TypeScript against the module for a typical object.
// Run from web/:
//   npx tsx packages/stage/src/linearMaterialWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { NO_WASM } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { linearMaterial, linearMaterialTs, type Closure, type LinearMaterial, type LinearType } from "./linearMaterialShapes.ts";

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

// calls made, and the ones the module answered (not handed back to the TypeScript)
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

const rnd = prng(0x2801);
const chance = (p: number): boolean => rnd() < p;
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(rnd() * xs.length)]!;
const TYPES: LinearType[] = ["board", "gyp", "stucco", "stuccoDetail", "plywood", "plywoodDetail", "roof", "deck", "deckFill", "deckFillDetail"];
const CLOSURES: Closure[] = ["none", "start", "end", "both"];

/** A path of 1 to 7 points, sometimes with a repeated point, sometimes closed (a made-up layout). */
function pathOf(valid: boolean): Pt[] {
  const n = valid ? 2 + Math.floor(rnd() * 6) : 1 + Math.floor(rnd() * 7);
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) pts.push({ x: rnd() * 8000 - 4000, y: rnd() * 8000 - 4000 });
  if (valid && chance(0.2) && n > 1) pts.splice(1, 0, { ...pts[0]! });
  if (!valid && chance(0.3)) pts[Math.floor(rnd() * pts.length)] = { x: NaN, y: 0 };
  return pts;
}

/** A material with the tool's default ranges (valid), or a mostly valid one with bad numbers sometimes. */
function materialOf(valid: boolean): LinearMaterial {
  const num = (lo: number, hi: number): number => lo + rnd() * (hi - lo);
  if (!valid) {
    return {
      type: pick(TYPES),
      offset: chance(0.5) ? 0 : num(-150, 150),
      thickness: pick([0, -3, NaN, Infinity, num(3, 300)]),
      pitch: pick([0, -4, NaN, num(15, 300)]),
      depth: pick([0, NaN, num(3, 90)]),
      closure: pick(CLOSURES),
      density: pick([0, NaN, num(0.00001, 0.0008)]),
    };
  }
  return {
    type: pick(TYPES),
    offset: chance(0.3) ? 0 : num(-150, 150),
    thickness: num(3, 300),
    pitch: num(15, 300),
    depth: num(3, 90),
    closure: pick(CLOSURES),
    density: num(0.00001, 0.0008),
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
  const path = pathOf(isValid);
  const closed = path.length >= 3 && chance(0.3);
  const m = materialOf(isValid);
  const before = answers.get(2801) ?? 0;
  const ts = outcome(() => linearMaterialTs(path, closed, m));
  const routed = outcome(() => linearMaterial(path, closed, m));
  const answered = (answers.get(2801) ?? 0) - before;
  if (!same(routed, ts)) check(false, `case ${c} (${m.type}, closed ${closed}) differs: ${JSON.stringify(ts).slice(0, 200)}`);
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
  const d = ts as { fills: Pt[][]; solid: Pt[][]; stones: Pt[][]; lines: Pt[][]; dots: Pt[] };
  if (d.fills.length + d.solid.length + d.stones.length + d.lines.length + d.dots.length > 0) nonEmpty++;
}
check(valid >= 1000, `at least 1,000 valid compared (${valid})`);
console.log(`valid compared ${valid.toLocaleString("en")} (non-empty ${nonEmpty.toLocaleString("en")}), messages ${messages}, handed to the TypeScript ${handed}, TypeScript threw ${threw}, of ${CASES}`);
console.log(`messages: ${[...seen].map(([t, n]) => `${n} x "${t.slice(0, 40)}"`).join("; ")}`);

// named cases: the bounds (a tiny pitch, a tiny thickness) and the bad-number hand-offs
const square: Pt[] = [
  { x: 0, y: 0 },
  { x: 3000, y: 0 },
  { x: 3000, y: 2000 },
];
const base: LinearMaterial = { type: "deck", offset: 0, thickness: 50, pitch: 1e-9, depth: 40, closure: "none", density: 0.001 };
const named: [string, Pt[], boolean, LinearMaterial][] = [
  ["deck with a tiny pitch", [{ x: 0, y: 0 }, { x: 900_000, y: 0 }], false, base],
  ["deck fill detail with a tiny pitch", [{ x: 0, y: 0 }, { x: 900_000, y: 0 }], false, { ...base, type: "deckFillDetail" }],
  ["stucco with a tiny thickness", square, false, { ...base, type: "stucco", thickness: 1e-6, pitch: 20, depth: 20 }],
  ["stucco detail on the square", square, true, { ...base, type: "stuccoDetail", thickness: 20, pitch: 20, depth: 20, density: 0.01 }],
  ["roof on a wall", [{ x: 0, y: 0 }, { x: 5000, y: 0 }], false, { ...base, type: "roof", thickness: 200, density: 0 }],
  ["gyp with a huge density", square, false, { ...base, type: "gyp", thickness: 100, density: 1 }],
  ["plywood detail of a short board", square, false, { ...base, type: "plywoodDetail", thickness: 30, pitch: 20, depth: 20 }],
  ["one point", [{ x: 1, y: 1 }], false, { ...base, type: "board", thickness: 20 }],
  ["a NaN point", [{ x: NaN, y: 1 }, { x: 4, y: 1 }], false, { ...base, type: "board", thickness: 20 }],
];
for (const [name, p, closed, m] of named) {
  const ts = outcome(() => linearMaterialTs(p, closed, m));
  const routed = outcome(() => linearMaterial(p, closed, m));
  check(same(routed, ts), `named case "${name}" differs`);
  console.log(`named "${name}": ${typeof ts === "string" ? ts.slice(0, 60) : typeof ts === "object" && ts !== null && "threw" in ts ? `threw ${String((ts as { threw: string }).threw).slice(0, 60)}` : "drawing"}`);
}

// time the TypeScript against the module for a typical object: a 12 m path, a 20 mm board and a 90 mm deck
const typical: Pt[] = [
  { x: 0, y: 0 },
  { x: 6000, y: 0 },
  { x: 12000, y: 1500 },
];
const boardMat: LinearMaterial = { type: "gyp", offset: 0, thickness: 20, pitch: 100, depth: 10, closure: "both", density: 0.0002 };
const deckMat: LinearMaterial = { type: "deckFill", offset: 0, thickness: 40, pitch: 150, depth: 60, closure: "start", density: 0.0002 };
for (const [name, m] of [["gyp board", boardMat], ["deck with fill", deckMat]] as const) {
  const reps = 2000;
  for (let w = 0; w < 2; w++) {
    let t0 = performance.now();
    for (let i = 0; i < reps; i++) linearMaterialTs(typical, false, m);
    const tsUs = ((performance.now() - t0) * 1000) / reps;
    t0 = performance.now();
    for (let i = 0; i < reps; i++) linearMaterial(typical, false, m);
    const wasmUs = ((performance.now() - t0) * 1000) / reps;
    if (w === 1) console.log(`timing ${name} (12 m path, ${reps} calls): TypeScript ${tsUs.toFixed(1)} us, module ${wasmUs.toFixed(1)} us`);
  }
}

console.log(failures === 0 ? "linearMaterialWasm.check: all passed" : `linearMaterialWasm.check: ${failures} failures`);
process.exit(failures === 0 ? 0 : 1);
