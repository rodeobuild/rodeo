// Checks site.wasm's grade limits around a pad (module 1, op 112: ../rust/src/grade_limits.rs, with the corners, ring area
// and ring crossing of grading.rs) against limitsAroundTs (siteGrading.ts), to the bit. Made-up pads of 1 to 9 corners
// (triangles and squares, clockwise and anticlockwise, with repeated and near-repeated corners, a few not closed in plan,
// and stars that cross themselves), with elevations, slopes and slope angles on both sides of zero; made-up surfaces (random
// clouds and grids with ties, from 3 to 160 points) with the ground read from heightLookup, so pads reach past the
// surface's edge; fixed distances and batters from zero to two to one; increments from none to a few metres. Each module
// answer is taken with wasm.strict (a handed-back call throws, so the check cannot pass on the TypeScript) and compared
// with limitsAroundTs to the bit, null answers included. The routed wrapper is checked once more. Degenerate inputs (a pad
// of two corners, a zero offset, a zero increment) are compared too. Times the TypeScript against the module on a pad of
// 40 corners over a 200 by 200 surface. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/limitsAroundWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2, flatPts3, heightLookup, surfaceOfTs, type Pt3, type SiteModifier, type Surface } from "./siteModelShapes.ts";
import { limitsAround, limitsAroundTs, type LimitOptions } from "./siteGrading.ts";

let failures = 0;
let cases = 0;
let outlines = 0;
let nulls = 0;
let points = 0;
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
const rand = prng(20261223);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pickOf = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];

/** The first place two lists differ, as Object.is sees them, or null when they agree to the bit. */
function diffNums(got: ArrayLike<number>, want: readonly number[]): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let i = 0; i < want.length; i++) if (!Object.is(got[i], want[i])) return `number ${i}: ${got[i]} against ${want[i]}`;
  return null;
}

/** A made-up pad ring: a polygon or a star, either way round, with a few repeated corners. */
function padRing(cx: number, cy: number, U: number): Pt[] {
  const sides = 1 + Math.floor(rand() * 9);
  const star = rand() < 0.25;
  const ring: Pt[] = [];
  for (let s = 0; s < sides; s++) {
    const a = (2 * Math.PI * s) / Math.max(1, sides) + between(-0.2, 0.2);
    const r = star && s % 2 ? U * between(0.05, 0.3) : U * between(0.1, 0.6);
    ring.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  if (rand() < 0.2 && ring.length) ring.push({ ...ring[0] });
  return rand() < 0.5 ? ring : [...ring].reverse();
}

/** A made-up surface: random points, or a grid with ties, triangulated by the TypeScript. */
function surfaceOf(kind: number, n: number, U: number): Surface | null {
  const raw: Pt3[] = [];
  if (kind === 0) {
    for (let i = 0; i < n; i++) raw.push([between(0, U), between(0, U), between(-5, 50)]);
  } else {
    const side = Math.max(2, Math.round(Math.sqrt(n)));
    for (let i = 0; i < side; i++) for (let j = 0; j < side; j++) raw.push([(U * i) / (side - 1), (U * j) / (side - 1), Math.round(between(0, 6)) * 0.5]);
  }
  return surfaceOfTs(raw);
}

/** The options as the module takes them: [offset, has slope, slope, has increment, increment]. */
const encodeOptions = (o: LimitOptions): Float64Array =>
  Float64Array.of(o.offset, o.slope === null ? 0 : 1, o.slope ?? 0, o.increment === null ? 0 : 1, o.increment ?? 0);

function randomOptions(U: number): LimitOptions {
  return {
    offset: pickOf([0, between(0, U / 4), between(0, 30), 2000, 1e5]),
    slope: pickOf([null, between(0.05, 2), 0.5, 1]),
    increment: pickOf([null, 0, -1, between(0.5, U / 3 + 1), 1500, 5000]),
  };
}

const SIZES = [3, 4, 9, 16, 30, 60, 160];
for (let round = 0; round < 300; round++) {
  const U = [1, 5, 40, 250, 600][round % 5];
  const surface = surfaceOf(round % 2, pickOf(SIZES), U);
  if (!surface || surface.triangles.length === 0) continue;
  const at = heightLookup(surface);
  for (let k = 0; k < 5; k++) {
    const cx = between(-0.5 * U, 1.5 * U);
    const cy = between(-0.5 * U, 1.5 * U);
    const ring = padRing(cx, cy, U * between(0.05, 0.6));
    const pad: SiteModifier = {
      kind: "pad",
      ring,
      elevation: between(-5, 300),
      slope: pickOf([0, between(-0.6, 0.6), between(-2, 2)]),
      slopeAngle: between(-400, 400),
    };
    const o = randomOptions(U);
    const want = limitsAroundTs(pad, at, o);
    const got = wasm.strict(112, [
      flatPts2(pad.ring),
      Float64Array.of(pad.elevation, pad.slope, pad.slopeAngle),
      flatPts3(surface.points),
      surface.triangles,
      encodeOptions(o),
    ]);
    cases++;
    if (want === null) {
      nulls++;
      check(got === null, `round ${round} pad ${k}: the module says null where the TypeScript does`);
    } else {
      outlines++;
      points += want.length;
      check(got !== null, `round ${round} pad ${k}: the module is null where the TypeScript is not`);
      if (got !== null) {
        const d = diffNums(got as Float64Array, want.flatMap((p) => [p.x, p.y]));
        check(d === null, `round ${round} pad ${k}: ${d}`);
      }
    }
    const routed = limitsAround(pad, at, o);
    check(
      (routed === null && want === null) || (routed !== null && want !== null && diffNums(routed.flatMap((p) => [p.x, p.y]), want.flatMap((p) => [p.x, p.y])) === null),
      `limitsAround routed round ${round} pad ${k}`,
    );
  }
}

// degenerate inputs
const square: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
const tri: Surface = { points: [[-50, -50, 0], [200, -50, 3], [-50, 200, 1]], triangles: [0, 1, 2] };
const triAt = heightLookup(tri);
const degenerate: [string, () => void][] = [
  ["two corners: no outline", () => {
    const pad: SiteModifier = { kind: "pad", ring: [{ x: 0, y: 0 }, { x: 5, y: 5 }], elevation: 1, slope: 0, slopeAngle: 0 };
    const got = wasm.strict(112, [flatPts2(pad.ring), Float64Array.of(1, 0, 0), flatPts3(tri.points), tri.triangles, Float64Array.of(10, 0, 0, 0, 0)]);
    check(got === null && limitsAroundTs(pad, triAt, { offset: 10, slope: null, increment: null }) === null, "a pad of two corners has no limits");
  }],
  ["a zero offset with batters", () => {
    const pad: SiteModifier = { kind: "pad", ring: square, elevation: 1, slope: 0, slopeAngle: 0 };
    const o = { offset: 0, slope: 1, increment: 2 };
    const want = limitsAroundTs(pad, triAt, o);
    const got = wasm.strict(112, [flatPts2(pad.ring), Float64Array.of(1, 0, 0), flatPts3(tri.points), tri.triangles, encodeOptions(o)]);
    check(want === null ? got === null : diffNums(got as Float64Array, want.flatMap((p) => [p.x, p.y])) === null, "a zero offset");
  }],
  ["a square at a fixed distance, past the surface's edge", () => {
    const pad: SiteModifier = { kind: "pad", ring: square.map((p) => ({ x: p.x + 500, y: p.y + 500 })), elevation: 2, slope: 0.1, slopeAngle: 30 };
    const o = { offset: 2000, slope: null, increment: null };
    const want = limitsAroundTs(pad, triAt, o);
    const got = wasm.strict(112, [flatPts2(pad.ring), Float64Array.of(2, 0.1, 30), flatPts3(tri.points), tri.triangles, encodeOptions(o)]);
    check(want !== null && diffNums(got as Float64Array, want.flatMap((p) => [p.x, p.y])) === null, "a square at a fixed distance");
  }],
];
for (const [name, run] of degenerate) {
  cases++;
  try {
    run();
  } catch (e) {
    check(false, `${name} threw: ${String(e)}`);
  }
}

// timing: a 40-corner pad with 200 metres of increments, over a 200 by 200 surface of 2,000 points
const big: Pt3[] = [];
for (let i = 0; i < 2000; i++) big.push([between(0, 200000), between(0, 200000), 10 * Math.sin(i * 0.37) + between(0, 2)]);
const bigSurface = surfaceOfTs(big) as Surface;
const bigAt = heightLookup(bigSurface);
const bigPad: SiteModifier = {
  kind: "pad",
  ring: Array.from({ length: 40 }, (_, i) => ({ x: 100000 + 30000 * Math.cos((2 * Math.PI * i) / 40), y: 100000 + 30000 * Math.sin((2 * Math.PI * i) / 40) })),
  elevation: 20,
  slope: 0.3,
  slopeAngle: 45,
};
const bigOpts: LimitOptions = { offset: 40000, slope: 0.5, increment: 2000 };
function timed(label: string, fn: () => unknown, reps: number): number {
  let best = Infinity;
  for (let k = 0; k < reps; k++) {
    const t0 = performance.now();
    fn();
    best = Math.min(best, performance.now() - t0);
  }
  console.log(`${label}: ${best.toFixed(3)} ms`);
  return best;
}
const tsTime = timed("limitsAround 40 corners, batters, TypeScript", () => limitsAroundTs(bigPad, bigAt, bigOpts), 5);
// the routed call, as the editor makes it: the surface is held in the module (heldGround.ts), so a pad sends its own numbers
const modTime = timed("limitsAround 40 corners, batters, module (routed, surface held)", () => limitsAround(bigPad, bigAt, bigOpts), 5);
check(wasm.warm(2903), "the held limitsAround ran in the module (op 2903)");
console.log(`times: limitsAround ${(tsTime / modTime).toFixed(2)}x (TypeScript over module)`);

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${outlines} outlines of ${points} points, ${nulls} null answers)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
