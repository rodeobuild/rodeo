// Checks stage.wasm (the Rust in ../rust, module 19: panel_shapes.rs, op 1902) against panelShapes.ts's nextConnectorPortsTs
// body: nextConnectorPorts gives the same port numbers, in order, on seeded made-up inputs: codes (MIC, FOH-B, a padded
// code with spaces, unicode, empty), starts from 0 (no number) to 900 (fractions among them), counts from 0 to 80, and
// taken ports made near the start so that they collide. The starts of 0 or less answer zeros in both bodies (no module
// call). Odd inputs (a NaN start, a NaN count, a fractional count) are checked for the same answer too. Each valid call
// must reach the module (checked strictly). Then times the TypeScript against the module for a typical connector panel.
// Run from web/:
//   npx tsx packages/stage/src/panelShapesConnectorWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { connectorPort, nextConnectorPorts, nextConnectorPortsTs } from "./panelShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { ports: 0, skipped: 0, deep: 0 };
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

/** Equal to the bit, item by item in order (Object.is for numbers, so -0 and 0 differ). */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** Whether the module hands the input to the TypeScript (strict, so a hand-off shows). */
function handedBy(op: number, input: unknown[]): boolean {
  try {
    wasm.strict(op, input);
    return false;
  } catch (err) {
    if (err instanceof HandedToTypeScript) return true;
    throw err;
  }
}

const r = prng(1902);
const CODES = ["MIC", "FOH-B", "  SPK ", "Ünï", "", "A1"];
function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}

for (let i = 0; i < 600; i++) {
  const code = CODES[Math.floor(r() * CODES.length)]!;
  const start = r() < 0.1 ? 0 : r() < 0.1 ? num(0, 900) : Math.floor(r() * 120);
  const count = r() < 0.1 ? 0 : Math.floor(r() * 81);
  const taken = new Set<string>();
  const near = Math.floor(r() * 14);
  for (let k = 0; k < near; k++) taken.add(connectorPort(code, 1 + Math.floor(r() * 130)));
  if (r() < 0.2) taken.add("---");
  cases++;
  if (start > 0) check(!handedBy(1902, [[code], [start, count], [...taken]]), `nextConnectorPorts ${i}: handed to TypeScript`);
  const got = nextConnectorPorts(code, start, count, taken);
  const want = nextConnectorPortsTs(code, start, count, taken);
  if (want.some((n) => n > 0)) nonEmpty.ports++;
  if (want.some((n) => n > 9)) nonEmpty.deep++;
  check(same(got, want), `nextConnectorPorts ${i} ("${code}" from ${start}, ${count} ports, ${taken.size} taken): module and TypeScript differ`);
}

// odd inputs: a NaN start, a NaN count, a fractional count (the module hands these to the TypeScript, which must agree)
for (const [start, count] of [
  [Number.NaN, 3],
  [4, Number.NaN],
  [4, 2.5],
  [2, -1],
] as const) {
  cases++;
  const got = nextConnectorPorts("MIC", start, count, new Set(["MIC02"]));
  const want = nextConnectorPortsTs("MIC", start, count, new Set(["MIC02"]));
  if (want.length > 0) nonEmpty.skipped++;
  check(same(got, want), `nextConnectorPorts odd start ${start} count ${count}: module and TypeScript differ`);
}

// timing: the TypeScript body against the module for a typical connector panel (6 ports, 2 taken)
const typicalTaken = new Set([connectorPort("MIC", 1), connectorPort("MIC", 4)]);
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const tsMs = time(() => nextConnectorPortsTs("MIC", 1, 6, typicalTaken), 3000);
const wasmMs = time(() => nextConnectorPorts("MIC", 1, 6, typicalTaken), 3000);

console.log(
  `panelShapes nextConnectorPorts: cases ${cases}, non-empty ${nonEmpty.ports} (with numbers past 9: ${nonEmpty.deep}), odd inputs with ports ${nonEmpty.skipped}, failures ${failures}`,
);
console.log(`timing (ms per call): nextConnectorPorts 6 ports, 2 taken TypeScript ${tsMs.toFixed(5)}, module ${wasmMs.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("panelShapes nextConnectorPorts: all checks passed");
