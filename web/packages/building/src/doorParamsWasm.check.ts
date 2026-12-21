// Checks building.wasm's ops 1203 (arcPoints), 1204 (doorParams) and 1205 (windowParams) in rust/src/door_window.rs against
// the TypeScript bodies in doorWindowFields.ts and doorWindowShapes.ts, to the bit, on seeded made-up records: numbers, NaN,
// infinities, text (empty, "Head of Window", "Custom", config names, unknown names), booleans, absent fields and mistyped
// values, over the fields each reader reads. The routed functions run with the module strict (a hand-off or a trap throws).
// Then times the TypeScript against the module. Run from web/:
//   npx tsx packages/building/src/doorParamsWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { arcPoints, arcPointsTs } from "./doorWindowShapes.ts";
import { DOOR_READS, WINDOW_READS, doorParams, doorParamsTs, windowParams, windowParamsTs } from "./doorWindowFields.ts";

let failures = 0;
let cases = 0;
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

function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const realCall = wasm.call;
function strictly<T>(f: () => T): T {
  (wasm as unknown as { call: unknown }).call = (op: number, input: unknown) => wasm.strict(op, input);
  try {
    return f();
  } finally {
    (wasm as unknown as { call: unknown }).call = realCall;
  }
}

async function tsOnly<T>(f: () => T): Promise<T> {
  await wasm.use(null);
  try {
    return f();
  } finally {
    await wasm.use(bytes);
  }
}

const DOOR_CONFIGS = ["Swing Simple", "Swing Bi-part", "Slider", "Opening", "Cased Opening", "Revolving", "Nope"];
const WINDOW_CONFIGS = ["Fixed Glass", "Casement", "Awning", "Opening", "Sliding (H)", "Louver", "Nope"];
const TEXTS = ["", "Head of Window", "Sill of Window", "Custom", "Panel", "Glass", "Solid", "Swing", "x"];

function randomValue(r: () => number, names: readonly string[]): unknown {
  const k = r();
  if (k < 0.05) return undefined;
  if (k < 0.1) return NaN;
  if (k < 0.12) return Infinity;
  if (k < 0.14) return -Infinity;
  if (k < 0.16) return 12345;
  if (k < 0.2) return r() < 0.5;
  if (k < 0.25) return "" + Math.floor(r() * 9);
  if (k < 0.35) return TEXTS[Math.floor(r() * TEXTS.length)];
  if (k < 0.45) return names[Math.floor(r() * names.length)];
  if (k < 0.5) return r() < 0.5 ? 0 : -0;
  if (k < 0.55) return Math.round((r() - 0.5) * 20) / 2;
  return (r() - 0.5) * 6000;
}

function randomRecord(r: () => number, reads: readonly string[], configs: readonly string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of reads) {
    if (f === "Config" || f === "SashOperation" || f === "CustSashOpPopup") out[f] = randomValue(r, configs);
    else out[f] = randomValue(r, [...TEXTS, ...configs]);
  }
  // an absent field now and then: the get returns undefined for it
  return out;
}

function getterOf(rec: Record<string, unknown>): (f: string) => unknown {
  return (f) => rec[f];
}

const WALLS = [0, 100, 200, 350.5, NaN];

// ---- doorParams ----
for (let k = 0; k < 3000; k++) {
  const r = prng(70100 + k);
  const rec = randomRecord(r, DOOR_READS, DOOR_CONFIGS);
  const wall = WALLS[k % WALLS.length];
  const ts = await tsOnly(() => doorParamsTs(getterOf(rec), wall));
  const mod = strictly(() => doorParams(getterOf(rec), wall));
  cases++;
  check(same(ts, mod), `doorParams ${k} differs: ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)}`);
}

// ---- windowParams ----
for (let k = 0; k < 3000; k++) {
  const r = prng(71100 + k);
  const rec = randomRecord(r, WINDOW_READS, WINDOW_CONFIGS);
  const wall = WALLS[k % WALLS.length];
  const ts = await tsOnly(() => windowParamsTs(getterOf(rec), wall));
  const mod = strictly(() => windowParams(getterOf(rec), wall));
  cases++;
  check(same(ts, mod), `windowParams ${k} differs: ts ${JSON.stringify(ts)}, module ${JSON.stringify(mod)}`);
}

// ---- arcPoints ----
for (let k = 0; k < 1500; k++) {
  const r = prng(72100 + k);
  const a = {
    centre: { x: (r() - 0.5) * 6000, y: (r() - 0.5) * 6000 },
    radius: r() < 0.05 ? 0 : r() * 1500,
    start: (r() - 0.5) * 720,
    sweep: (r() - 0.5) * 360,
  };
  const steps = 24;
  const ts = await tsOnly(() => arcPointsTs(a, steps));
  const mod = strictly(() => arcPoints(a, steps));
  cases++;
  check(same(ts, mod), `arcPoints ${k} differs`);
}

// timing on a typical record
function time(label: string, f: () => unknown, reps: number): number {
  for (let i = 0; i < 1000; i++) f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  const per = ((performance.now() - t0) * 1000) / reps;
  console.log(`  ${label}: ${per.toFixed(3)} µs per call`);
  return per;
}
{
  const r = prng(73100);
  const door = randomRecord(r, DOOR_READS, DOOR_CONFIGS);
  const win = randomRecord(r, WINDOW_READS, WINDOW_CONFIGS);
  console.log("a typical record");
  const tsD = await tsOnly(() => time("doorParams TypeScript", () => doorParamsTs(getterOf(door), 200), 20000));
  const modD = time("doorParams module", () => strictly(() => doorParams(getterOf(door), 200)), 20000);
  const tsW = await tsOnly(() => time("windowParams TypeScript", () => windowParamsTs(getterOf(win), 200), 20000));
  const modW = time("windowParams module", () => strictly(() => windowParams(getterOf(win), 200)), 20000);
  console.log(`  ratios (module / TypeScript): doorParams ${(modD / tsD).toFixed(2)}, windowParams ${(modW / tsW).toFixed(2)}`);
}

console.log(`${cases} inputs compared, ${failures} differences`);
if (failures) process.exit(1);
