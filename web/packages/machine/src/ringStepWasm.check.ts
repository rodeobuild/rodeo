// Checks machine.wasm's retaining ring step (module 22, op 2201: rust/src/fastener_step.rs's ring_step) against
// ringShapes.ts's retainingRingStepTs, the same values to the bit, on seeded rings: the ASME, DIN and washer tables, and
// made-up circlips (internal and external), E-rings (reinforced or not) and C-rings, every view, placed and turned at any
// point and angle, tiny, huge, zero and negative sizes. A refusal is compared as its code (1 to 5). A call the module hands
// over is counted, not compared. Then times the TypeScript step against the module for a typical ring. Run from web/:
//   npx tsx packages/machine/src/ringStepWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure machine.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { HandedToTypeScript } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { ASME_RINGS, DIN_RINGS, RETAINING_WASHERS, retainingRingStep, retainingRingStepTs, type Ring, type RingStep, type RingView } from "./ringShapes.ts";

let failures = 0;
let cases = 0;
let drawn = 0;
let refused = 0;
let handed = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../machine.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `machine.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k, i) => k === kb[i] && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

/** A seeded made-up figure: zero, negative, tiny, huge, or a typical millimetre figure. */
function size(r: () => number): number {
  const k = r();
  if (k < 0.06) return 0;
  if (k < 0.12) return -(r() * 60);
  if (k < 0.17) return 1e-7 * (1 + r());
  if (k < 0.2) return 1e5 * (1 + r());
  return Math.round(r() * 8000) / 100;
}
function pick<T>(r: () => number, xs: readonly T[]): T {
  return xs[Math.floor(r() * xs.length)]!;
}

/** A made-up ring of any form, with its figures from `size`. */
function madeUp(r: () => number): Ring {
  const k = r();
  if (k < 0.4) return { form: "circlip", internal: r() < 0.5, free: size(r), thickness: size(r), widest: size(r), narrowest: size(r), lug: size(r), hole: size(r) } as Ring;
  if (k < 0.75) return { form: "e", reinforced: r() < 0.5, inside: size(r), outside: size(r), thickness: size(r), band: size(r), opening: size(r) } as Ring;
  return { form: "c", inside: size(r), outside: size(r), thickness: size(r) } as Ring;
}

/** machine.wasm's arguments for a ring at a placement (as ringShapes.ts sends them for op 2201). */
function argsOf(ring: Ring, view: RingView, at: { x: number; y: number }, angle: number): unknown[] {
  const args: unknown[] =
    ring.form === "circlip"
      ? ["circlip", ring.internal ? 1 : 0, ring.free, ring.thickness, ring.widest, ring.narrowest, ring.lug, ring.hole, view]
      : ring.form === "e"
        ? ["e", ring.reinforced ? 1 : 0, ring.inside, ring.outside, ring.thickness, ring.band, ring.opening, 0, view]
        : ["c", 0, ring.inside, ring.outside, ring.thickness, 0, 0, 0, view];
  return [...args, at.x, at.y, angle];
}

const VIEWS: RingView[] = ["front", "section", "solid"];
const tables: Ring[] = [
  ...ASME_RINGS.flatMap((t) => t.sizes.map((s) => s.ring)),
  ...DIN_RINGS.flatMap((t) => t.sizes.map((s) => s.ring)),
  ...RETAINING_WASHERS.map((s) => s.ring),
];

const CASES = 2400;
const name = "retainingRingStep";
const r = prng(2201);
for (let i = 0; i < CASES; i++) {
  const ring = r() < 0.5 ? pick(r, tables) : madeUp(r);
  const view = pick(r, VIEWS);
  const at = { x: size(r), y: size(r) };
  const angle = r() < 0.3 ? 0 : (r() - 0.5) * 2 * Math.PI;
  cases++;
  try {
    wasm.strict(2201, argsOf(ring, view, at, angle));
  } catch (err) {
    if (err instanceof HandedToTypeScript) {
      handed++;
      continue;
    }
    throw err;
  }
  const want: RingStep = retainingRingStepTs(ring, view, at, angle);
  const routed: RingStep = retainingRingStep(ring, view, at, angle);
  if (want.status === 1) refused++;
  else drawn++;
  check(same(routed, want), `${name} case ${i} (${ring.form}, ${view})`);
}
console.log(`${name}: ${cases} cases, ${drawn} drawn, ${refused} refused, ${handed} handed`);

// Timing: a typical DIN shaft ring from the front, the TypeScript step against the module (per call, best of three).
function time(label: string, ts: () => unknown, mod: () => unknown, n: number): void {
  const best = (f: () => unknown): number => {
    let bestMs = Infinity;
    for (let rep = 0; rep < 3; rep++) {
      const t0 = performance.now();
      for (let i = 0; i < n; i++) f();
      bestMs = Math.min(bestMs, (performance.now() - t0) / n);
    }
    return bestMs;
  };
  const tsMs = best(ts);
  const modMs = best(mod);
  console.log(`time ${label}: TS ${(tsMs * 1000).toFixed(2)} us, module ${(modMs * 1000).toFixed(2)} us per call`);
}
{
  const ring = DIN_RINGS[2]!.sizes[8]!.ring;
  const at = { x: 10, y: 20 };
  time("retainingRingStep (DIN shaft, front)", () => retainingRingStepTs(ring, "front", at, 0.5), () => retainingRingStep(ring, "front", at, 0.5), 20000);
}

console.log(failures === 0 ? "all checks passed" : `${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
