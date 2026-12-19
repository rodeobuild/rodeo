// Checks stage.wasm (the Rust in ../rust, module 9: legend_shapes.rs, op 901) against legendShapes.ts's legendLayoutTs: the
// same layout to the bit and in the same key order, on seeded made-up legends: titles from none to 60 characters, 0 to 40
// rows with signal names from one to 30 characters (some with a non-ASCII letter), counts shown and hidden, and scales from
// 0.001 to 1000 (zero among them). Then times the TypeScript against the module for a legend of 12 rows.
// Run from web/:
//   npx tsx packages/stage/src/legendShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { legendLayout, legendLayoutTs, type LegendRow } from "./legendShapes.ts";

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

const r = prng(901);
const LETTERS = "abcdefghijklmnopqrstuvwxyz ABCDEFGHIJKLMNOPQRSTUVWXYZ-/";
const SCALES = [0.001, 0.25, 1, 1.5, 25.4, 1000, 0];

function text(max: number): string {
  const n = Math.floor(r() * (max + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += r() < 0.03 ? "é" : LETTERS[Math.floor(r() * LETTERS.length)]!;
  return s;
}

function rowsGen(): LegendRow[] {
  const n = r() < 0.1 ? 0 : r() < 0.2 ? 1 : Math.floor(r() * 41);
  return Array.from({ length: n }, () => ({
    signal: text(r() < 0.1 ? 30 : 12),
    letter: "A",
    ink: "#336699",
    count: 1 + Math.floor(r() * 9),
  }));
}

for (let i = 0; i < 1500; i++) {
  const title = text(r() < 0.1 ? 0 : 60);
  const rows = rowsGen();
  const showCount = r() < 0.5;
  const scale = r() < 0.2 ? SCALES[Math.floor(r() * SCALES.length)]! : 0.001 + r() * 40;
  cases++;
  const raw = strictOr(901, [title.length, rows.map((x) => x.signal.length), showCount, scale]);
  if (raw === HANDED) handed++;
  const want = legendLayoutTs(title, rows, showCount, scale);
  const got = legendLayout(title, rows, showCount, scale);
  if (rows.length > 0) nonEmpty++;
  check(same(got, want), `legend ${i} (${rows.length} rows, title ${title.length}, scale ${scale}): module and TypeScript differ`);
}
check(handed === 0, `no case handed to the TypeScript (${handed})`);

// timing: a legend of 12 rows with a counts column, the TypeScript body against the module (through the routed wrapper)
const twelve: LegendRow[] = Array.from({ length: 12 }, (_, i) => ({ signal: `Signal ${i}`, letter: "A", ink: "#336699", count: i + 1 }));
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const tsMs = time(() => legendLayoutTs("Legend", twelve, true, 1), 5000);
const wasmMs = time(() => legendLayout("Legend", twelve, true, 1), 5000);

console.log(`legendLayout: cases ${cases}, with rows ${nonEmpty}, handed to TypeScript ${handed}, failures ${failures}`);
console.log(`timing (ms per call, 12 rows): TypeScript ${tsMs.toFixed(5)}, module ${wasmMs.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("legendLayout: all checks passed");
