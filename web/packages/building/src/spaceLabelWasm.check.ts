// Checks building.wasm (the Rust in ../rust, module 6: space_label.rs, op 601) against spaceLabel.ts's labelLayoutTs (the
// TypeScript body): the same values to the bit, on seeded made-up label layouts: 0 to 8 lines of names, numbers and other
// lines, heights from tiny to large, text rotations of 0 and any angle, every alignment, the underline and number-box
// flags both ways, and points at the origin and far away. Then times the TypeScript against the module.
// Run from web/:
//   npx tsx packages/building/src/spaceLabelWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure building.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { flatLabelLines, labelLayoutTs, type LabelLayoutLine } from "./spaceLabel.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../building.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `building.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

function args(lines: LabelLayoutLine[], at: { x: number; y: number }, turn: number, hAlign: number, scale: number, ul: boolean, box: boolean): unknown[] {
  return [flatLabelLines(lines), [at.x, at.y], turn, hAlign, scale, ul, box];
}

for (let seed = 1; seed <= 3000; seed++) {
  const rand = prng(seed * 2741);
  const r = (a: number, b: number) => a + rand() * (b - a);
  const n = Math.floor(rand() * 9);
  const lines: LabelLayoutLine[] = [];
  for (let i = 0; i < n; i++) {
    const role = Math.floor(rand() * 3) as 0 | 1 | 2;
    const mm = rand() < 0.1 ? r(0.01, 0.5) : rand() < 0.5 ? 3.5 : r(1, 6);
    const chars = Math.floor(rand() * 30);
    lines.push({ mm, chars, role });
  }
  const at = rand() < 0.1 ? { x: 0, y: 0 } : rand() < 0.1 ? { x: r(1e6, 9e6), y: r(-9e6, -1e6) } : { x: r(-5000, 5000), y: r(-5000, 5000) };
  const turn = rand() < 0.4 ? 0 : rand() < 0.2 ? [90, 180, -45, 720][Math.floor(rand() * 4)]! : r(-400, 400);
  const hAlign = [1, 2, 3][Math.floor(rand() * 3)]!;
  const scale = rand() < 0.5 ? 1 : r(0.01, 120);
  const ul = rand() < 0.5;
  const box = rand() < 0.5;
  const want = labelLayoutTs(lines, at, turn, hAlign, scale, ul, box);
  cases++;
  if (want.length) nonEmpty++;
  const got = strictOr(601, args(lines, at, turn, hAlign, scale, ul, box));
  if (got === HANDED) {
    handed++;
    continue;
  }
  check(same(got, want), `labelLayout seed ${seed}`);
}

// Timing: a 6-line label, the TypeScript against the module
const sample: LabelLayoutLine[] = [
  { mm: 3.5, chars: 12, role: 1 },
  { mm: 2.5, chars: 4, role: 2 },
  { mm: 2.5, chars: 9, role: 0 },
  { mm: 2.5, chars: 14, role: 0 },
  { mm: 2.5, chars: 6, role: 0 },
  { mm: 2.5, chars: 11, role: 0 },
];
const time = (f: () => unknown): number => {
  f();
  const t0 = performance.now();
  for (let n = 0; n < 2000; n++) f();
  return (performance.now() - t0) / 2000;
};
const tsMs = time(() => labelLayoutTs(sample, { x: 100, y: 200 }, 30, 2, 50, true, true));
const wasmMs = time(() => strictOr(601, args(sample, { x: 100, y: 200 }, 30, 2, 50, true, true)));
console.log(`timing, 6-line label: ${(tsMs * 1000).toFixed(2)} µs TypeScript, ${(wasmMs * 1000).toFixed(2)} µs module`);

console.log(`cases ${cases}, non-empty ${nonEmpty}, handed to TypeScript ${handed}, failures ${failures}`);
if (failures) process.exit(1);
