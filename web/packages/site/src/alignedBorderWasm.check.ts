// Checks site.wasm's aligned modifiers' heights and the surface's border rings (module 53: op 5301 alignedHeights,
// op 5302 borderRings, ../rust/src/aligned_border.rs) against the TypeScript they replace (siteModelShapes.ts's
// alignedHeightsTs and borderRingsTs), to the bit. Made-up modifiers of every kind that reads heights (pads, lines with and
// without an end height, contours with their old lines, paths with sample sets, aligned modifiers with corner heights, beds,
// spoils, grade limits), in lists of 0 to 7, last drawn last; rings of 1 to 9 corners on and off the surface; reaches from
// zero to a few hundred metres; and made-up surfaces (random clouds and grids with ties, from 3 to 160 points) for the
// border rings, edges with one, two and several loops. Each module answer is taken with wasm.strict (a handed-back call
// throws, so the check cannot pass on the TypeScript) and compared with the TypeScript body to the bit (Object.is). The
// routed wrappers are checked once more. Degenerate inputs (no modifiers, an empty ring, a surface with no triangles) are
// compared too. Times the TypeScript against the module for a long aligned ring. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/alignedBorderWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import {
  alignedHeights,
  alignedHeightsTs,
  borderRings,
  borderRingsTs,
  chainModifier,
  flatPts2,
  flatPts3,
  surfaceOfTs,
  type Pt3,
  type Surface,
  type SiteModifier,
} from "./siteModelShapes.ts";

let failures = 0;
let cases = 0;
let heightCount = 0;
let loopCount = 0;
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
const rand = prng(20261222);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);
const pickOf = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];

/** The first place two lists differ, as Object.is sees them, or null when they agree to the bit. */
function diffNums(got: ArrayLike<number>, want: readonly number[]): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let i = 0; i < want.length; i++) if (!Object.is(got[i], want[i])) return `number ${i}: ${got[i]} against ${want[i]}`;
  return null;
}

/** A made-up ring of `n` corners around (cx, cy). */
function ringAt(cx: number, cy: number, radius: number, n: number): Pt[] {
  const out: Pt[] = [];
  for (let s = 0; s < n; s++) {
    const a = (2 * Math.PI * s) / n + between(-0.2, 0.2);
    const r = radius * between(0.5, 1);
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
  }
  return out;
}

/** A made-up modifier of a kind that reads heights. */
function modifierOf(U: number): SiteModifier {
  const cx = between(-U, 2 * U);
  const cy = between(-U, 2 * U);
  const base = { elevation: between(-20, 300), slope: between(-0.5, 0.5), slopeAngle: between(-360, 360) };
  const k = rand();
  if (k < 0.25) return { kind: "pad", ring: ringAt(cx, cy, U * between(0.1, 0.8), 3 + Math.floor(rand() * 6)), ...base };
  if (k < 0.4) return { kind: "line", ring: ringAt(cx, cy, U * between(0.1, 0.8), 2 + Math.floor(rand() * 5)), ...base, ...(rand() < 0.6 ? { end: between(-20, 300) } : {}) };
  if (k < 0.5) return { kind: "contour", ring: ringAt(cx, cy, U * between(0.1, 0.8), 2 + Math.floor(rand() * 5)), ...base, old: ringAt(cx, cy, U * 0.5, 3), ...(rand() < 0.5 ? { end: 10 } : {}) };
  if (k < 0.6) {
    const ring = ringAt(cx, cy, U * between(0.1, 0.8), 3 + Math.floor(rand() * 5));
    const samples: Pt3[] = ring.map((p) => [p.x, p.y, between(0, 200)]);
    return { kind: "path", ring, ...base, samples };
  }
  if (k < 0.75) {
    const n = 3 + Math.floor(rand() * 6);
    const ring = ringAt(cx, cy, U * between(0.1, 0.8), n);
    const heights = ring.map(() => between(0, 300));
    return { kind: "aligned", ring, ...base, heights };
  }
  if (k < 0.85) return { kind: "spoil", ring: ringAt(cx, cy, U * between(0.1, 0.5), 4), ...base };
  if (k < 0.92) return { kind: "limits", ring: ringAt(cx, cy, U * between(0.1, 0.5), 4), ...base, level: between(0, 200) };
  return { kind: "bed", ring: ringAt(cx, cy, U * between(0.1, 0.5), 4), ...base, classIndex: 3 };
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

const flatBorder = (rings: Pt[][]): number[][] => rings.map((r) => r.flatMap((p) => [p.x, p.y]));

const SIZES = [3, 4, 9, 16, 30, 60, 160];
for (let round = 0; round < 320; round++) {
  const U = [1, 5, 40, 250, 600][round % 5];
  const others: SiteModifier[] = [];
  const count = Math.floor(rand() * 8);
  for (let i = 0; i < count; i++) others.push(modifierOf(U));
  const wire = others.map(chainModifier);
  for (let k = 0; k < 3; k++) {
    const ring = ringAt(between(-U, 2 * U), between(-U, 2 * U), U * between(0.05, 1.2), 1 + Math.floor(rand() * 9));
    const own = between(-50, 400);
    const reach = pickOf([0, between(0, 300), between(0, U / 3), 1e6]);
    const want = alignedHeightsTs(ring, others, own, reach);
    const got = wasm.strict(5301, [wire, flatPts2(ring), own, reach]) as Float64Array;
    cases++;
    heightCount += want.length;
    const d = diffNums(got, want);
    check(d === null, `alignedHeights round ${round} ring ${k}: ${d}`);
    const routed = alignedHeights(ring, others, own, reach);
    check(diffNums(routed, want) === null, `alignedHeights routed round ${round} ring ${k}`);
  }

  // border rings of a made-up surface
  const surface = surfaceOf(round % 2, pickOf(SIZES), U);
  if (surface) {
    const want = flatBorder(borderRingsTs(surface));
    const got = wasm.strict(5302, [flatPts3(surface.points), surface.triangles]) as Float64Array[];
    cases++;
    loopCount += want.length;
    check(got.length === want.length, `borderRings round ${round}: ${got.length} rings against ${want.length}`);
    for (let r = 0; r < Math.min(got.length, want.length); r++) {
      const d = diffNums(got[r], want[r]);
      check(d === null, `borderRings round ${round} ring ${r}: ${d}`);
    }
    const routed = flatBorder(borderRings(surface));
    check(routed.length === want.length && routed.every((r, i) => diffNums(r, want[i]) === null), `borderRings routed round ${round}`);
  }
}

// degenerate inputs
const tri: Surface = { points: [[0, 0, 0], [10, 0, 1], [0, 10, 2]], triangles: [0, 1, 2] };
const empty: Surface = { points: [], triangles: [] };
const square: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
const degenerate: [string, () => void][] = [
  ["aligned heights with no modifiers", () => {
    const got = wasm.strict(5301, [[], flatPts2(square), 7, 100]) as Float64Array;
    check(diffNums(got, [7, 7, 7, 7]) === null, "no modifiers: the own elevation at each corner");
  }],
  ["aligned heights of an empty ring", () => {
    const got = wasm.strict(5301, [[], flatPts2([]), 7, 100]) as Float64Array;
    check(got.length === 0, "an empty ring has no corners");
  }],
  ["aligned heights with a pad under the corners", () => {
    const pad: SiteModifier = { kind: "pad", ring: square, elevation: 5, slope: 0, slopeAngle: 0 };
    const want = alignedHeightsTs(square, [pad], 1, 0);
    const got = wasm.strict(5301, [[chainModifier(pad)], flatPts2(square), 1, 0]) as Float64Array;
    check(diffNums(got, want) === null, "a pad under the corners");
  }],
  ["border rings of a surface with no triangles", () => {
    const got = wasm.strict(5302, [flatPts3(empty.points), empty.triangles]) as Float64Array[];
    check(got.length === 0, "no triangles, no border");
  }],
  ["border rings of one triangle", () => {
    const want = flatBorder(borderRingsTs(tri));
    const got = wasm.strict(5302, [flatPts3(tri.points), tri.triangles]) as Float64Array[];
    check(got.length === want.length && got.every((f, i) => diffNums(f, want[i]) === null), "one triangle's border");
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

// timing: a long aligned ring (2,000 corners) among 12 modifiers, and a 200 by 200 surface's border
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
const longRing = ringAt(100, 100, 90, 2000);
const mods: SiteModifier[] = Array.from({ length: 12 }, () => modifierOf(200));
const modsWire = mods.map(chainModifier);
const tsAligned = timed("alignedHeights 2,000 corners, 12 modifiers, TypeScript", () => alignedHeightsTs(longRing, mods, 5, 300), 3);
const modAligned = timed("alignedHeights 2,000 corners, 12 modifiers, module", () => wasm.strict(5301, [modsWire, flatPts2(longRing), 5, 300]), 3);
const bigSurface = surfaceOfTs(Array.from({ length: 2000 }, (_, i) => [((i * 37) % 200) + Math.sin(i), ((i * 91) % 200) + Math.cos(i), 10 * Math.sin(i * 0.37)] as Pt3)) as Surface;
const tsBorder = timed("borderRings 2,000-point surface, TypeScript", () => borderRingsTs(bigSurface), 3);
const modBorder = timed("borderRings 2,000-point surface, module", () => wasm.strict(5302, [flatPts3(bigSurface.points), bigSurface.triangles]), 3);
console.log(`times: alignedHeights ${(tsAligned / modAligned).toFixed(2)}x, borderRings ${(tsBorder / modBorder).toFixed(2)}x (TypeScript over module)`);

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${heightCount} aligned corners, ${loopCount} border rings)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
