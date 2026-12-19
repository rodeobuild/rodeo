// Checks stage.wasm (the Rust in ../rust, module 7: rack_ruler.rs, op 701) against rackRulerShapes.ts's rackRulerTs: the
// same drawing to the bit and in the same key order, on seeded made-up rulers: 1 to 120 units (1, 5, 42, 100 among them),
// text heights from tiny to large, Base Offsets negative, zero and large, length labels short, long, empty and non-ASCII,
// and the bad inputs (no units, a fraction of a unit, a zero text height, a NaN offset) that must come back as the
// TypeScript's messages or hand off. Then times the TypeScript against the module for a typical 42 RU ruler.
// Run from web/:
//   npx tsx packages/stage/src/rackRulerWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { rackRuler, rackRulerTs, type RackRuler } from "./rackRulerShapes.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let messages = 0;
let handed = 0;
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

/** Equal to the bit, key by key in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch (err) {
    if (err instanceof HandedToTypeScript) return HANDED;
    throw err;
  }
}

const r = prng(701);
const NAMES = ["U", "Heading", "A very long column heading for the drawing units", "mm", "", "Ft/in ×"];
/** length labels: short, long, empty, non-ASCII, an emoji (two UTF-16 units) */
function labelOf(mm: number, kind: number): string {
  switch (kind) {
    case 0:
      return (mm / 44.45).toFixed(1);
    case 1:
      return `${Math.round(mm)} mm`;
    case 2:
      return "";
    case 3:
      return `${(mm / 25.4).toFixed(3)}" ×  ′`;
    case 4:
      return "🙂 ".repeat(1 + Math.floor(mm / 500));
    default:
      return `L${mm}`;
  }
}

function rulerGen(): RackRuler {
  const kind = Math.floor(r() * 6);
  const pick = r();
  const units = pick < 0.1 ? 1 : pick < 0.2 ? 5 : pick < 0.3 ? 42 : pick < 0.35 ? 100 : 1 + Math.floor(r() * 120);
  const heights = [0.01, 0.5, 1, 2.5, 3.3, 7, 12, 40, 100];
  const textHeight = r() < 0.7 ? heights[Math.floor(r() * heights.length)]! : 0.01 + r() * 30;
  const baseOffset = r() < 0.3 ? 0 : r() < 0.5 ? -(r() * 4000) : r() * 4000;
  const name = NAMES[Math.floor(r() * NAMES.length)]!;
  return { units, baseOffset, textHeight, unitName: name, length: (mm: number) => labelOf(mm, kind) };
}

for (let i = 0; i < 1500; i++) {
  const ruler = rulerGen();
  cases++;
  const input = [ruler.units, ruler.baseOffset, ruler.textHeight, Array.from({ length: Math.floor(ruler.units / 5) + 1 }, (_, k) => ruler.length(5 * k * 44.45))];
  const raw = strictOr(701, input);
  if (raw === HANDED) handed++;
  const want = rackRulerTs(ruler);
  const got = rackRuler(ruler);
  if (typeof want === "string") messages++;
  else nonEmpty++;
  check(same(got, want), `ruler ${i} (${ruler.units} RU, text ${ruler.textHeight}): module and TypeScript differ`);
}

// the bad inputs: the TypeScript's messages, and the hand-offs that go to the TypeScript body
const bad: RackRuler[] = [
  { units: 0, baseOffset: 0, textHeight: 2, unitName: "U", length: () => "x" },
  { units: 2.5, baseOffset: 0, textHeight: 2, unitName: "U", length: () => "x" },
  { units: 10, baseOffset: 0, textHeight: 0, unitName: "U", length: () => "x" },
  { units: 10, baseOffset: Number.NaN, textHeight: 2, unitName: "U", length: () => "x" },
  { units: 10, baseOffset: 0, textHeight: Number.NaN, unitName: "U", length: () => "x" },
  { units: 42, baseOffset: 12, textHeight: 2.5, unitName: "Heights", length: (mm) => `${mm}` },
];
for (const b of bad) {
  cases++;
  const want = rackRulerTs(b);
  const got = rackRuler(b);
  if (typeof want === "string") messages++;
  check(same(got, want), `bad ruler (${b.units} RU, offset ${b.baseOffset}, text ${b.textHeight}): module and TypeScript differ`);
}
check(handed === 0, `no case handed to the TypeScript (${handed})`);
check(messages >= 4, `the bad inputs give messages (${messages})`);

// timing: a typical 42 RU ruler, the TypeScript body against the module (through the routed wrapper)
const typical: RackRuler = { units: 42, baseOffset: 0, textHeight: 2.5, unitName: "U", length: (mm) => (mm / 25.4).toFixed(1) };
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const tsMs = time(() => rackRulerTs(typical), 2000);
const wasmMs = time(() => rackRuler(typical), 2000);

console.log(`rackRuler: cases ${cases}, drawings ${nonEmpty}, messages ${messages}, handed to TypeScript ${handed}, failures ${failures}`);
console.log(`timing (ms per call, 42 RU ruler): TypeScript ${tsMs.toFixed(4)}, module ${wasmMs.toFixed(4)}`);
if (failures > 0) process.exit(1);
console.log("rackRuler: all checks passed");
