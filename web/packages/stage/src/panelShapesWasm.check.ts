// Checks stage.wasm (the Rust in ../rust, module 19: panel_shapes.rs, op 1901) against panelShapes.ts's nextPortsTs body:
// nextPorts gives the same places to the bit and in the same key order, on seeded made-up inputs: prefixes (TP, J, CTP_,
// unicode and empty), groups (A, lower case, unicode letters, none, several letters), starts from before the first port
// to past the panel's size (fractions and zero among them), counts from 0 to 60, port sizes from 1 to 50 (and 999), and
// taken and other panels made near the start so that they collide. Odd inputs (a NaN start, a NaN size) are checked for
// the same answer too. Each valid call must reach the module (checked strictly). Then times the TypeScript against the
// module for a typical panel. Run from web/:
//   npx tsx packages/stage/src/panelShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { groupOf, nextPorts, nextPortsTs, type PortPlace, portKey, panelName } from "./panelShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { places: 0, panels: 0, skipped: 0 };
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

const r = prng(1901);
const PREFIXES = ["TP", "J", "CTP_", "Ünïcode", "", "A-1"];
const GROUPS = ["A", "B", "ab", "FOH", "", "ß", "Küche", "c3"];
function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}

for (let i = 0; i < 600; i++) {
  const prefix = PREFIXES[Math.floor(r() * PREFIXES.length)]!;
  const group = GROUPS[Math.floor(r() * GROUPS.length)]!;
  const start: PortPlace = {
    group,
    panel: r() < 0.1 ? num(-2, 4) : 1 + Math.floor(r() * 5),
    port: r() < 0.1 ? num(-2, 60) : Math.floor(r() * 50) - 1,
  };
  const size = r() < 0.05 ? 999 : r() < 0.1 ? num(1, 50) : 1 + Math.floor(r() * 40);
  const count = r() < 0.1 ? 0 : Math.floor(r() * 61);
  // taken ports and panels near the start, so the skips happen
  const taken = new Set<string>();
  const others = new Set<string>();
  const near = 1 + Math.floor(r() * 12);
  for (let k = 0; k < near; k++) {
    const p = { group: r() < 0.8 ? groupOf(group) : "B", panel: 1 + Math.floor(r() * 4), port: 1 + Math.floor(r() * size) };
    if (r() < 0.8) taken.add(portKey(panelName(prefix, p), p.port));
    if (r() < 0.2) others.add(panelName(prefix, p));
  }
  cases++;
  const valid = Number.isFinite(start.panel) && Number.isFinite(start.port) && Number.isFinite(size);
  if (valid) check(!handedBy(1901, [[prefix, groupOf(group)], [start.panel, start.port, count, size], [...taken], [...others]]), `nextPorts ${i}: handed to TypeScript`);
  const got = nextPorts(prefix, start, count, size, taken, others);
  const want = nextPortsTs(prefix, start, count, size, taken, others);
  if (want.length > 0) nonEmpty.places++;
  if (want.some((p) => p.panel > 1)) nonEmpty.panels++;
  check(same(got, want), `nextPorts ${i} (${prefix}/${group}, from ${start.panel}/${start.port}, ${count} ports, size ${size}): module and TypeScript differ`);
}

// odd inputs: a NaN start and a NaN size (handed to the TypeScript, which must still agree)
for (const [start, size] of [
  [{ group: "A", panel: Number.NaN, port: 3 }, 8],
  [{ group: "A", panel: 1, port: 1 }, Number.NaN],
  [{ group: "", panel: 0, port: 0 }, 0],
] as const) {
  cases++;
  const got = nextPorts("TP", start, 5, size, new Set(), new Set());
  const want = nextPortsTs("TP", start, 5, size, new Set(), new Set());
  if (want.length > 0) nonEmpty.skipped++;
  check(same(got, want), `nextPorts odd start ${JSON.stringify(start)} size ${size}: module and TypeScript differ`);
}

// timing: the TypeScript body against the module for a typical panel (12 ports, 3 taken, 32 to a panel)
const typicalTaken = new Set([portKey("TPA1", 1), portKey("TPA1", 2), portKey("TPA1", 5)]);
const typicalStart: PortPlace = { group: "A", panel: 1, port: 1 };
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const tsMs = time(() => nextPortsTs("TP", typicalStart, 12, 32, typicalTaken), 3000);
const wasmMs = time(() => nextPorts("TP", typicalStart, 12, 32, typicalTaken), 3000);

console.log(
  `panelShapes nextPorts: cases ${cases}, non-empty ${nonEmpty.places} (past panel 1: ${nonEmpty.panels}), odd inputs with ports ${nonEmpty.skipped}, failures ${failures}`,
);
console.log(`timing (ms per call): nextPorts 12 ports, 3 taken TypeScript ${tsMs.toFixed(5)}, module ${wasmMs.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("panelShapes nextPorts: all checks passed");
