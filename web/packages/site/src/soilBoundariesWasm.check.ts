// Checks site.wasm's Soil Profile boundaries (the Rust in ../rust/src/soil_profile.rs, module 25, op 2501) against the
// TypeScript it replaces (soilBoundaries.ts's boundariesTs), the same values to the bit: seeded made-up layer stacks of
// none to eight layers (zero, tiny, huge and negative thicknesses included), widths from zero to 12,000, paper scales,
// wobbles from none to 2 and point counts from one to 400. Each valid case must be answered by the module (wasm.strict
// does not hand it back), and the module's boundaries must match the TypeScript point for point, to the bit. Invalid
// point counts (fractions, negatives, NaN) must come back from the routed boundaries exactly as the TypeScript gives them.
// Then times the TypeScript against the module on a typical column. Run from web/:
//   npx tsx packages/site/src/soilBoundariesWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { GroundLayer } from "./ground.ts";
import { wasm } from "./wasm.ts";
import { boundaries, boundariesTs } from "./soilBoundaries.ts";
import type { Pt } from "@rodeo.build/vwx";

let failures = 0;
let cases = 0;
let compared = 0;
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

const THICKNESSES = [0.5, 1, 2.5, 0, 1e-9, 7.25, 1e6, -1.5, 0.05, 3];
const WIDTHS = [0, 1, 60, 500, 12000.5];
const SCALES = [0, 1, 12.5, 3.333, 1000, 0.001];
const WAVY = [0, 0.35, 1, 2, -0.5, 0.0001];
const SAMPLES = [1, 2, 3, 24, 25, 400];

function sameValue(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  return a === b;
}

function sameRows(a: readonly (readonly Pt[])[], b: readonly (readonly Pt[])[]): string | null {
  if (a.length !== b.length) return `${a.length} boundaries, the TypeScript ${b.length}`;
  for (let j = 0; j < a.length; j++) {
    if (a[j]!.length !== b[j]!.length) return `boundary ${j}: ${a[j]!.length} points, the TypeScript ${b[j]!.length}`;
    for (let i = 0; i < a[j]!.length; i++) {
      const p = a[j]![i]!;
      const q = b[j]![i]!;
      if (!sameValue(p.x, q.x) || !sameValue(p.y, q.y)) return `boundary ${j} point ${i}`;
    }
  }
  return null;
}

// The module's own answer for the same input, decoded into rows as boundaries does; null when the module does not answer.
function moduleRows(layers: readonly GroundLayer[], width: number, scale: number, wavy: number, samples: number): Pt[][] | null {
  try {
    const f = wasm.strict(2501, [width, scale, wavy, samples, Float64Array.from(layers, (l) => l.thickness)]) as Float64Array;
    const rows: Pt[][] = [];
    let at = 0;
    for (let j = 0; j <= layers.length; j++) {
      const row: Pt[] = [];
      for (let i = 0; i < samples; i++) {
        row.push({ x: f[at]!, y: f[at + 1]! });
        at += 2;
      }
      rows.push(row);
    }
    return rows;
  } catch {
    return null;
  }
}

const rand = prng(20261219);
function pick<T>(xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)]!;
}

// Valid cases: every one must be answered by the module and match the TypeScript to the bit.
for (let c = 0; c < 3200; c++) {
  const n = Math.floor(rand() * 9);
  const layers = Array.from({ length: n }, () => {
    const t = rand() < 0.5 ? pick(THICKNESSES) : 0.05 + rand() * 6;
    return { thickness: t } as unknown as GroundLayer;
  });
  const width = rand() < 0.5 ? pick(WIDTHS) : rand() * 800;
  const scale = rand() < 0.5 ? pick(SCALES) : rand() * 20;
  const wavy = rand() < 0.5 ? pick(WAVY) : rand() * 1.5;
  const samples = pick(SAMPLES);
  cases++;
  const ts = boundariesTs(layers, width, scale, wavy, samples);
  const mod = moduleRows(layers, width, scale, wavy, samples);
  if (mod === null) {
    handed++;
    check(false, `case ${c}: the module did not answer (${n} layers, ${samples} points)`);
    continue;
  }
  compared++;
  const diff = sameRows(mod, ts);
  check(diff === null, `case ${c}: module against TypeScript: ${diff} (${n} layers, width ${width}, samples ${samples})`);
  const routed = boundaries(layers, width, scale, wavy, samples);
  const d2 = sameRows(routed, ts);
  check(d2 === null, `case ${c}: routed boundaries against TypeScript: ${d2}`);
}

// Point counts the module hands back (not whole, negative, NaN): the routed boundaries must still give the TypeScript's answer.
const odd = [1.5, -1, NaN, 2.25];
for (const samples of odd) {
  const layers = [{ thickness: 1 } as GroundLayer, { thickness: 2 } as GroundLayer];
  cases++;
  const ts = boundariesTs(layers, 40, 10, 0.35, samples);
  const routed = boundaries(layers, 40, 10, 0.35, samples);
  const diff = sameRows(routed, ts);
  check(diff === null, `handed-back samples ${samples}: ${diff}`);
}

check(compared >= 1000, `at least 1,000 valid cases compared (${compared})`);
check(handed === 0, `no valid case handed back (${handed})`);

// Timing on a typical column: four layers, 80 mm wide, 12 mm a metre, 24 points, best of three over many calls.
const typical = ["topsoil", "clay", "gravel", "rock"].map((_, i) => ({ thickness: 0.6 + i * 0.4 }) as GroundLayer);
function time(fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let r = 0; r < 3; r++) {
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    best = Math.min(best, (performance.now() - t0) / reps);
  }
  return best;
}
const reps = 4000;
const tsMs = time(() => boundariesTs(typical, 80, 12, 0.35, 24), reps);
const modMs = time(() => boundaries(typical, 80, 12, 0.35, 24), reps);
console.log(`timing (4 layers, 24 points, per call): TypeScript ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us`);

console.log(failures === 0 ? `all checks passed (${cases} cases, ${compared} valid compared, ${handed} handed back)` : `${failures} FAILED`);
process.exit(failures === 0 ? 0 : 1);
