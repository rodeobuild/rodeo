// Checks geom.wasm's xor (../rust/src/surface_booleans.rs, module 15, op 1503: polygon-clipping's even-odd xor of the
// outlines, which cutSection.ts's 2D section cut takes) against xorRawTs (polygon-clipping's xor) on seeded made-up
// loops: overlapping, nested (holes), disjoint, touching, identical, collinear edges, repeated points, many loops, one
// loop, none, and the closing point repeated. Every comparison is the module's own answer through wasm.strict, so a
// hand-off or a trap fails it. Then times a 50-loop, 200-point section, TypeScript against the module (best of three,
// warm). Run from web/:
//   npx tsx packages/geom/src/surfaceXorWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { decodeRaw, encode, xorRawTs } from "./surfaceBooleans.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
let withHoles = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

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

/** The module's answer, straight from geom.wasm (wasm.strict throws where it would hand the input to the TypeScript). */
function moduleXor(outlines: readonly (readonly Pt[])[]): unknown {
  return decodeRaw(wasm.strict(1503, encode(0, outlines)));
}

/** Two MultiPolygons the same to the bit, rings and their order included (Object.is on every number). */
function sameMulti(a: unknown, b: unknown): boolean {
  return JSON.stringify(a, (_k, v) => (typeof v === "number" && Object.is(v, -0) ? "-0" : v)) === JSON.stringify(b, (_k, v) => (typeof v === "number" && Object.is(v, -0) ? "-0" : v));
}

/** A loop of n points round a centre with a jittered radius (may self-touch, may repeat points). */
function loop(rnd: () => number, cx: number, cy: number, r: number, n: number, repeat: boolean): Pt[] {
  const pts: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const rr = r * (0.7 + 0.6 * rnd());
    pts.push({ x: cx + rr * Math.cos(a), y: cy + rr * Math.sin(a) });
  }
  if (repeat && n > 0) pts.push({ ...pts[0]! });
  return pts;
}

function square(x0: number, y0: number, x1: number, y1: number): Pt[] {
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

// The edge cases, by hand.
const hand: (readonly (readonly Pt[])[])[] = [
  [],
  [square(0, 0, 1, 1)],
  [square(0, 0, 1, 1), square(0, 0, 1, 1)],
  [square(0, 0, 10, 10), square(2, 2, 8, 8)],
  [square(0, 0, 10, 10), square(2, 2, 8, 8), square(4, 4, 6, 6)],
  [square(0, 0, 2, 2), square(2, 0, 4, 2)],
  [square(0, 0, 4, 0 + 4), square(0, 2, 4, 6)],
  [square(0, 0, 4, 4), square(4, 0, 8, 4), square(8, 0, 12, 4)],
  [square(0, 0, 3, 3), [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 3 }, { x: 0, y: 3 }]],
  [[{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 2 }, { x: 2, y: 2 }, { x: 0, y: 2 }]],
  [square(0, 0, 1, 1), square(5, 5, 6, 6), square(0.5, 0.5, 5.5, 5.5)],
];
for (const outlines of hand) {
  cases++;
  const ts = xorRawTs(outlines);
  if (ts.length > 0) nonEmpty++;
  check(sameMulti(moduleXor(outlines), ts), `hand case ${cases} (${outlines.length} loops)`);
}

// Seeded made-up loops.
for (let seed = 1; seed <= 400; seed++) {
  const rnd = prng(seed * 7919);
  const count = 1 + Math.floor(rnd() * 5);
  const outlines: Pt[][] = [];
  for (let k = 0; k < count; k++) {
    const cx = (rnd() - 0.5) * 6;
    const cy = (rnd() - 0.5) * 6;
    const r = 0.5 + rnd() * 4;
    const n = 3 + Math.floor(rnd() * 14);
    outlines.push(rnd() < 0.2 ? square(cx - r, cy - r, cx + r, cy + r) : loop(rnd, cx, cy, r, n, rnd() < 0.2));
  }
  const ts = xorRawTs(outlines);
  cases++;
  if (ts.length > 0) nonEmpty++;
  if (ts.some((p) => p.length > 1)) withHoles++;
  check(sameMulti(moduleXor(outlines), ts), `seeded case ${seed} (${count} loops)`);
}

// Timing: 50 loops of 200 points, overlapping, best of three, warm.
{
  const rnd = prng(42);
  const big: Pt[][] = [];
  for (let k = 0; k < 50; k++) big.push(loop(rnd, (rnd() - 0.5) * 4, (rnd() - 0.5) * 4, 3 + rnd() * 3, 200, false));
  const time = (f: () => unknown): number => {
    let best = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsMs = time(() => xorRawTs(big));
  const modMs = time(() => moduleXor(big));
  console.log(`xor of 50 loops x 200 points: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (best of 3, warm)`);
  check(sameMulti(moduleXor(big), xorRawTs(big)), "timing set");
  cases++;
}

console.log(`${cases} comparisons (${nonEmpty} non-empty, ${withHoles} with holes), ${failures} differences`);
if (failures > 0) process.exit(1);
