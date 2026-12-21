// Checks site.wasm's surface reads for the tools (module 44: flowArrows op 4401, labelsAlong op 4402, surfaceElement op
// 4403, ../rust/src/surface_pick.rs) against the TypeScript they replace (siteModelShapes.ts's flowArrowsTs, labelsAlongTs
// and surfaceElementTs): made-up surfaces of 3 to 160 points (random and on a grid, with ties and degenerate triangles),
// their boxes, wanted spacings from zero to a fifth of the box, both styles of arrow, levels and click lines, and pick
// places at, near and far from the vertices. Each module answer is taken with wasm.strict (a handed-back call throws,
// so the check cannot pass on the TypeScript) and compared with the TypeScript body to the bit (Object.is). The routed
// wrappers are checked once more against the TypeScript. Degenerate inputs (no triangles, a NaN spacing, a zero-area
// box, a NaN place) are compared too. The module's time against the TypeScript is printed for a 200 by 200 surface.
// Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/surfacePickWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import {
  boxOf,
  surfaceOfTs,
  heightLookup,
  flatPts2,
  flatPts3,
  drapedFaces,
  drapedFacesTs,
  flowArrows,
  flowArrowsTs,
  labelsAlong,
  labelsAlongTs,
  surfaceElement,
  surfaceElementTs,
  type Pt3,
  type Surface,
} from "./siteModelShapes.ts";

let failures = 0;
let cases = 0;
let found = 0;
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

/** The first place two lists differ, as Object.is sees them, or null when they agree to the bit. */
function diffNums(got: ArrayLike<number>, want: readonly number[]): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let i = 0; i < want.length; i++) if (!Object.is(got[i], want[i])) return `number ${i}: ${got[i]} against ${want[i]}`;
  return null;
}

/** The module's flat answer for the flowArrows TypeScript list (four numbers a segment, as flowArrowsTs draws them). */
function flatSegments(list: readonly [Pt, Pt][]): number[] {
  return list.flatMap(([a, b]) => [a.x, a.y, b.x, b.y]);
}

/** A made-up surface: random points, or points on a grid with ties, then triangulated by the TypeScript. */
function surfaceOf(kind: number, n: number, U: number): Surface | null {
  const raw: Pt3[] = [];
  if (kind === 0) {
    for (let i = 0; i < n; i++) raw.push([between(0, U), between(0, U), between(-5, 50)]);
  } else {
    const side = Math.max(2, Math.round(Math.sqrt(n)));
    for (let i = 0; i < side; i++) {
      for (let j = 0; j < side; j++) raw.push([(U * i) / (side - 1), (U * j) / (side - 1), Math.round(between(0, 6)) * 0.5]);
    }
  }
  return surfaceOfTs(raw);
}

function pick(surface: Surface, U: number): { x: number; y: number } {
  const pts = surface.points;
  if (rand() < 0.2) {
    const v = pts[Math.floor(rand() * pts.length)];
    return { x: v[0], y: v[1] };
  }
  return { x: between(-0.1 * U, 1.1 * U), y: between(-0.1 * U, 1.1 * U) };
}

const SIZES = [3, 4, 9, 16, 30, 60, 160];
let flowCount = 0;
let labelCount = 0;
let pickCount = 0;
for (let round = 0; round < 420; round++) {
  const kind = round % 2;
  const U = [1, 5, 40, 250, 600][round % 5];
  const n = SIZES[Math.floor(rand() * SIZES.length)];
  const surface = surfaceOf(kind, n, U);
  if (!surface) continue;
  const box = boxOf(surface);
  const at = heightLookup(surface);
  const fp = flatPts3(surface.points);

  // flowArrows: the module's segments against the TypeScript's, for a few spacings and both styles
  for (const wanted of [0, between(0.2, U / 5), U / 3, Number.NaN]) {
    for (const scaled of [false, true]) {
      const want = flatSegments(flowArrowsTs(at, box, wanted, scaled));
      const got = wasm.strict(4401, [fp, surface.triangles, Float64Array.of(box.x0, box.y0, box.x1, box.y1, wanted, scaled ? 1 : 0)]) as Float64Array;
      cases++;
      flowCount++;
      const d = diffNums(got, want);
      check(d === null, `flowArrows round ${round} wanted ${wanted} scaled ${scaled}: ${d}`);
      const routedSegments = flatSegments(flowArrows(at, box, wanted, scaled));
      check(diffNums(routedSegments, want) === null, `flowArrows routed round ${round} wanted ${wanted} scaled ${scaled}`);
      if (want.length) found++;
    }
  }

  // labelsAlong: a few levels and click lines
  const zs = [surface.points.reduce((m, p) => Math.min(m, p[2]), Infinity), surface.points.reduce((m, p) => Math.max(m, p[2]), -Infinity)];
  const levels = [between(zs[0], zs[1]), (zs[0] + zs[1]) / 2, zs[0] + 0.25 * (zs[1] - zs[0]), zs[1]].filter((z) => Number.isFinite(z));
  const clicks: Pt[] = [];
  for (let k = 0; k < 2 + Math.floor(rand() * 4); k++) clicks.push({ x: between(box.x0 - 0.1 * U, box.x1 + 0.1 * U), y: between(box.y0 - 0.1 * U, box.y1 + 0.1 * U) });
  const wantLabels = labelsAlongTs(surface, levels, clicks);
  const flatWant = wantLabels.flatMap((l) => [l.x, l.y, l.z]);
  const gotLabels = wasm.strict(4402, [fp, surface.triangles, Float64Array.from(levels), flatPts2(clicks)]) as Float64Array;
  cases++;
  labelCount++;
  const dl = diffNums(gotLabels, flatWant);
  check(dl === null, `labelsAlong round ${round}: ${dl}`);
  const routed = labelsAlong(surface, levels, clicks);
  check(routed.length === wantLabels.length && routed.every((l, i) => Object.is(l.x, wantLabels[i].x) && Object.is(l.y, wantLabels[i].y) && Object.is(l.z, wantLabels[i].z)), `labelsAlong routed round ${round}`);
  if (wantLabels.length) found++;

  // drapedFaces: a texture bed's ring (random polygons, some past the surface's edge, and boxes) and a lift
  for (let k = 0; k < 2; k++) {
    const sides = 3 + Math.floor(rand() * 6);
    const cx = between(box.x0, box.x1);
    const cy = between(box.y0, box.y1);
    const ring: Pt[] = [];
    const radius = between(0, U / 2);
    for (let s = 0; s < sides; s++) {
      const a = (2 * Math.PI * s) / sides + between(-0.2, 0.2);
      ring.push({ x: cx + radius * Math.cos(a), y: cy + radius * Math.sin(a) });
    }
    const lift = between(-0.5, 2);
    const wantFaces = drapedFacesTs(surface, at, ring, lift).flat();
    const gotFaces = wasm.strict(4404, [fp, surface.triangles, flatPts2(ring), Float64Array.of(lift)]) as Float64Array;
    cases++;
    const dd = diffNums(gotFaces, wantFaces);
    check(dd === null, `drapedFaces round ${round} ring ${k}: ${dd}`);
    const routedFaces = drapedFaces(surface, at, ring, lift).flat();
    check(diffNums(routedFaces, wantFaces) === null, `drapedFaces routed round ${round} ring ${k}`);
    if (wantFaces.length) found++;
  }

  // surfaceElement: picks near, at and far from the vertices
  for (let k = 0; k < 6; k++) {
    const p = pick(surface, U);
    const near = [0, between(0, U / 10), U / 3, 1e9][k % 4];
    const want = surfaceElementTs(surface, p, near).flatMap((q) => [q.x, q.y]);
    const got = wasm.strict(4403, [fp, surface.triangles, Float64Array.of(p.x, p.y, near)]) as Float64Array;
    cases++;
    pickCount++;
    const dp = diffNums(got, want);
    check(dp === null, `surfaceElement round ${round} pick ${k}: ${dp}`);
    const routedPick = surfaceElement(surface, p, near).flatMap((q) => [q.x, q.y]);
    check(diffNums(routedPick, want) === null, `surfaceElement routed round ${round} pick ${k}`);
  }
}

// degenerate inputs, through the module and the routed wrappers
const empty: Surface = { points: [], triangles: [] };
const zeroAreaBox = { x0: 0, y0: 0, x1: 0, y1: 0 };
const tri: Surface = { points: [[0, 0, 0], [10, 0, 1], [0, 10, 2]], triangles: [0, 1, 2] };
const triAt = heightLookup(tri);
const degenerate: [string, () => void][] = [
  ["flowArrows on an empty surface", () => {
    const want = flatSegments(flowArrowsTs(heightLookup(empty), { x0: 0, y0: 0, x1: 10, y1: 10 }, 1, false));
    const got = wasm.call(4401, [flatPts3(empty.points), empty.triangles, Float64Array.of(0, 0, 10, 10, 1, 0)]);
    check(got === NO_WASM || diffNums(got as Float64Array, want) === null, "flowArrows on an empty surface");
  }],
  ["flowArrows on a zero-area box", () => {
    const want = flatSegments(flowArrowsTs(triAt, zeroAreaBox, 2, true));
    const got = wasm.strict(4401, [flatPts3(tri.points), tri.triangles, Float64Array.of(0, 0, 0, 0, 2, 1)]) as Float64Array;
    check(diffNums(got, want) === null, "flowArrows on a zero-area box");
  }],
  ["flowArrows with a NaN spacing draws nothing", () => {
    const got = wasm.strict(4401, [flatPts3(tri.points), tri.triangles, Float64Array.of(0, 0, 10, 10, Number.NaN, 0)]) as Float64Array;
    check(got.length === 0, "a NaN spacing draws nothing");
  }],
  ["labelsAlong with no levels", () => {
    const got = wasm.strict(4402, [flatPts3(tri.points), tri.triangles, Float64Array.of(), flatPts2([{ x: 0, y: 0 }, { x: 5, y: 5 }])]) as Float64Array;
    check(got.length === 0, "no levels, no labels");
  }],
  ["labelsAlong with one click", () => {
    const got = wasm.strict(4402, [flatPts3(tri.points), tri.triangles, Float64Array.of(1), flatPts2([{ x: 0, y: 0 }])]) as Float64Array;
    check(got.length === 0, "one click draws no line, no labels");
  }],
  ["surfaceElement with a NaN place", () => {
    const want = surfaceElementTs(tri, { x: Number.NaN, y: 1 }, 1).flatMap((q) => [q.x, q.y]);
    const got = wasm.call(4403, [flatPts3(tri.points), tri.triangles, Float64Array.of(Number.NaN, 1, 1)]);
    check(got === NO_WASM || diffNums(got as Float64Array, want) === null, "surfaceElement with a NaN place");
  }],
  ["surfaceElement on an empty surface", () => {
    const got = wasm.strict(4403, [flatPts3(empty.points), empty.triangles, Float64Array.of(0, 0, 5)]) as Float64Array;
    check(got.length === 0, "an empty surface has no vertices");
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

// timing: a 200 by 200 surface (an 8 by 8 grid of points, then a random cloud of 2,000), flowArrows at a typical spacing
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
const big: Pt3[] = [];
for (let i = 0; i < 2000; i++) big.push([between(0, 200), between(0, 200), 10 * Math.sin(i * 0.37) + between(0, 2)]);
const bigSurface = surfaceOfTs(big) as Surface;
const bigBox = boxOf(bigSurface);
const bigAt = heightLookup(bigSurface);
const bigFp = flatPts3(bigSurface.points);
const tsFlow = timed("flowArrows 200 by 200, TypeScript", () => flowArrowsTs(bigAt, bigBox, 4, true), 5);
const modFlow = timed("flowArrows 200 by 200, module", () => wasm.strict(4401, [bigFp, bigSurface.triangles, Float64Array.of(bigBox.x0, bigBox.y0, bigBox.x1, bigBox.y1, 4, 1)]), 5);
const tsLabels = timed("labelsAlong 12 clicks, TypeScript", () => labelsAlongTs(bigSurface, [2, 4, 6, 8], Array.from({ length: 12 }, (_, i) => ({ x: 10 + i * 15, y: 20 + i * 12 }))), 5);
const modLabels = timed("labelsAlong 12 clicks, module", () => wasm.strict(4402, [bigFp, bigSurface.triangles, Float64Array.of(2, 4, 6, 8), flatPts2(Array.from({ length: 12 }, (_, i) => ({ x: 10 + i * 15, y: 20 + i * 12 })))]), 5);
const tsPick = timed("surfaceElement 200 picks, TypeScript", () => { for (let i = 0; i < 200; i++) surfaceElementTs(bigSurface, { x: i, y: 100 - i / 2 }, 3); }, 3);
const modPick = timed("surfaceElement 200 picks, module", () => { for (let i = 0; i < 200; i++) wasm.strict(4403, [bigFp, bigSurface.triangles, Float64Array.of(i, 100 - i / 2, 3)]); }, 3);
console.log(`times: flowArrows ${(tsFlow / modFlow).toFixed(2)}x, labelsAlong ${(tsLabels / modLabels).toFixed(2)}x, surfaceElement ${(tsPick / modPick).toFixed(2)}x (TypeScript over module)`);

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${flowCount} flowArrows, ${labelCount} labelsAlong, ${pickCount} surfaceElement picks; ${found} with output)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
