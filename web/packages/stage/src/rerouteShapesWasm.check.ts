// Checks stage.wasm (the Rust in ../rust, module 18: reroute_shapes.rs, op 1801) against rerouteShapes.ts's busStepsTs body:
// busSteps gives the same numbers to the bit, on seeded made-up inputs: buses of 1 to 9 points (some with repeated points
// and some turning back on themselves, some zero-length), and 0 to 30 sources on either side of the bus, on it, past its
// ends, and at its corners; the ties of equal distance. Odd inputs (no sources; a bus with no points for a source, which
// the TypeScript throws on; a NaN point) are checked for the same answer, or the same throw. Each valid call must reach
// the module (checked strictly). Then times the TypeScript against the module for a typical bus. Run from web/:
//   npx tsx packages/stage/src/rerouteShapesWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure stage.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { busSteps, busStepsTs } from "./rerouteShapes.ts";

let failures = 0;
let cases = 0;
const nonEmpty = { steps: 0, left: 0, right: 0 };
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

/** The answer, or the throw's message, so both bodies can be compared. */
function outcome(fn: () => number[]): string {
  try {
    return JSON.stringify(fn().map((x) => (Object.is(x, -0) ? "-0" : x)));
  } catch (err) {
    return `throws ${(err as Error).name}`;
  }
}

const r = prng(1801);
const flat = (pts: readonly Pt[]): number[] => pts.flatMap((p) => [p.x, p.y]);
function num(lo: number, hi: number): number {
  return lo + r() * (hi - lo);
}
function pt(): Pt {
  return { x: num(-500, 500), y: num(-500, 500) };
}
function bus(): Pt[] {
  const n = 1 + Math.floor(r() * 9);
  const out: Pt[] = [pt()];
  for (let i = 1; i < n; i++) {
    const roll = r();
    if (roll < 0.1) out.push({ ...out[i - 1]! });
    else if (roll < 0.2) out.push({ x: out[i - 1]!.x + num(-1e-10, 1e-10), y: out[i - 1]!.y });
    else if (roll < 0.3) out.push({ x: 2 * out[i - 1]!.x - (out[i - 2] ?? out[i - 1])!.x, y: 2 * out[i - 1]!.y - (out[i - 2] ?? out[i - 1])!.y });
    else out.push(pt());
  }
  return out;
}
function sourcesOf(b: readonly Pt[]): Pt[] {
  const n = r() < 0.1 ? 0 : Math.floor(r() * 31);
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const roll = r();
    const k = Math.floor(r() * b.length);
    if (roll < 0.15) out.push({ ...b[k]! });
    else if (roll < 0.3) out.push({ x: b[0]!.x, y: b[0]!.y + num(-400, 400) });
    else if (roll < 0.4) out.push({ x: b[b.length - 1]!.x + num(-600, 600), y: b[b.length - 1]!.y });
    else out.push({ x: num(-600, 600), y: num(-600, 600) });
  }
  return out;
}

for (let i = 0; i < 600; i++) {
  const b = bus();
  const sources = sourcesOf(b);
  cases++;
  if (sources.length > 0) check(!handedBy(1801, [flat(b), flat(sources)]), `busSteps ${i}: handed to TypeScript`);
  const got = busSteps(b, sources);
  const want = busStepsTs(b, sources);
  if (want.some((s) => s !== 0)) nonEmpty.steps++;
  if (want.some((s) => s > 0)) nonEmpty.left++;
  if (want.some((s) => s < 0)) nonEmpty.right++;
  check(same(got, want), `busSteps ${i} (${b.length} bus points, ${sources.length} sources): module and TypeScript differ`);
}

// odd inputs: no sources; a bus with no points for a source (the TypeScript throws, and the module must throw too); NaN
const odd: [Pt[], Pt[]][] = [
  [[{ x: 0, y: 0 }], []],
  [[], []],
  [[], [{ x: 1, y: 2 }]],
  [[{ x: 0, y: 0 }, { x: Number.NaN, y: 3 }], [{ x: 5, y: 5 }]],
  [[{ x: 0, y: 0 }, { x: 0, y: 0 }], [{ x: 5, y: 5 }]],
  [[{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 5, y: 5 }, { x: 5, y: -5 }, { x: 0, y: 0 }]],
];
for (const [b, s] of odd) {
  cases++;
  const got = outcome(() => busSteps(b, s));
  const want = outcome(() => busStepsTs(b, s));
  check(got === want, `busSteps odd input (${b.length} bus, ${s.length} sources): module ${got} and TypeScript ${want} differ`);
}

// timing: the TypeScript body against the module for a typical bus (a turn, 12 sources on either side)
const typicalBus: Pt[] = [
  { x: 0, y: 0 },
  { x: 900, y: 0 },
  { x: 900, y: 600 },
];
const typicalSources: Pt[] = Array.from({ length: 12 }, (_, i) => ({ x: 100 + i * 60, y: i % 2 ? 20 : -20 }));
function time(fn: () => unknown, n: number): number {
  for (let i = 0; i < 200; i++) fn();
  const t0 = performance.now();
  for (let i = 0; i < n; i++) fn();
  return (performance.now() - t0) / n;
}
const tsMs = time(() => busStepsTs(typicalBus, typicalSources), 3000);
const wasmMs = time(() => busSteps(typicalBus, typicalSources), 3000);

console.log(
  `rerouteShapes busSteps: cases ${cases}, non-empty ${nonEmpty.steps} (with circuits on the left ${nonEmpty.left}, on the right ${nonEmpty.right}), failures ${failures}`,
);
console.log(`timing (ms per call): busSteps 3 bus points, 12 sources TypeScript ${tsMs.toFixed(5)}, module ${wasmMs.toFixed(5)}`);
if (failures > 0) process.exit(1);
console.log("rerouteShapes busSteps: all checks passed");
