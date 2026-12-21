// Checks site.wasm's import geometry (module 54: op 5401 polygonCentroid, op 5402 stitchRings, op 5403 ringsWithHoles;
// ../rust/src/site_import.rs) against the TypeScript they replace (shapes.ts's polygonCentroidTs, stitchRingsTs and
// ringsWithHolesTs), to the bit. Made-up polygons from none to twelve corners (clockwise and anticlockwise, collinear and
// zero-area, repeated corners, far from the origin); made-up multipolygon pieces: a ring cut into open ways of two to six
// corners, shuffled, some reversed, with a few that close nothing; made-up outers and inners, inners inside, across and
// outside the outers, with and without a repeated closing corner. Each module answer is taken with wasm.strict (a
// handed-back call throws, so the check cannot pass on the TypeScript) and compared with the TypeScript to the bit.
// The routed wrappers are checked once more. Degenerate inputs (no corners, two-corner pieces, an inner with no corner)
// are compared too. Times the TypeScript against the module on a 2,000-corner polygon and on 300 pieces. Run from web/:
//   perl -e 'alarm 600; exec @ARGV' node --expose-gc --import tsx packages/site/src/siteImportWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { polygonCentroid, polygonCentroidTs, ringsWithHoles, ringsWithHolesTs, stitchRings, stitchRingsTs } from "./shapes.ts";

let failures = 0;
let cases = 0;
let centroids = 0;
let rings = 0;
let holes = 0;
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
const rand = prng(20261225);
const between = (lo: number, hi: number): number => lo + rand() * (hi - lo);

/** The first place two lists differ, as Object.is sees them, or null when they agree to the bit. */
function diffNums(got: ArrayLike<number>, want: readonly number[]): string | null {
  if (got.length !== want.length) return `length ${got.length} against ${want.length}`;
  for (let i = 0; i < want.length; i++) if (!Object.is(got[i], want[i])) return `number ${i}: ${got[i]} against ${want[i]}`;
  return null;
}

const flat = (ring: readonly Pt[]): number[] => ring.flatMap((p) => [p.x, p.y]);

/** A made-up polygon around (cx, cy): random, collinear, or repeated corners. */
function polygonAt(cx: number, cy: number, U: number): Pt[] {
  const n = Math.floor(rand() * 13);
  const kind = rand();
  const out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (kind < 0.15) out.push({ x: cx + i * U * 0.1, y: cy + i * U * 0.1 });
    else {
      const a = (2 * Math.PI * i) / Math.max(1, n) + between(-0.2, 0.2);
      const r = U * between(0.2, 1);
      out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) });
    }
  }
  if (rand() < 0.2 && out.length) out.push({ ...out[0] });
  return rand() < 0.5 ? out : out.reverse();
}

/** A made-up multipolygon's pieces: a closed ring cut into open ways, shuffled, some reversed, some that close nothing. */
function piecesOf(cx: number, cy: number, U: number): Pt[][] {
  const n = 3 + Math.floor(rand() * 30);
  const loop: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    loop.push({ x: cx + U * Math.cos(a), y: cy + U * Math.sin(a) });
  }
  const pieces: Pt[][] = [];
  let at = 0;
  while (at < n) {
    const len = 2 + Math.floor(rand() * 5);
    const part: Pt[] = [];
    for (let k = 0; k <= len && at + k <= n + 1; k++) part.push({ ...loop[(at + k) % n] });
    pieces.push(part);
    at += len;
  }
  for (const p of pieces) if (rand() < 0.3) p.reverse();
  for (let k = 0; k < Math.floor(rand() * 3); k++) pieces.push([{ x: cx + between(-U, U), y: cy }, { x: cx + between(-U, U), y: cy + 5 }]);
  for (let i = pieces.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [pieces[i], pieces[j]] = [pieces[j], pieces[i]];
  }
  return pieces;
}

// polygonCentroid
for (let round = 0; round < 500; round++) {
  const U = [1, 5, 40, 2500, 1e5][round % 5];
  const poly = polygonAt(between(-U, U), between(-U, U), U);
  const want = polygonCentroidTs(poly);
  const got = wasm.strict(5401, [flatPts2(poly)]) as Float64Array;
  cases++;
  centroids++;
  check(diffNums(got, [want.x, want.y]) === null, `polygonCentroid round ${round}: ${diffNums(got, [want.x, want.y])}`);
  check(diffNums(flat([polygonCentroid(poly)]), flat([want])) === null, `polygonCentroid routed round ${round}`);
}

// stitchRings
for (let round = 0; round < 260; round++) {
  const U = [1, 5, 40, 250, 600][round % 5];
  const pieces = piecesOf(between(-U, U), between(-U, U), U);
  const want = stitchRingsTs(pieces).map(flat);
  const got = wasm.strict(5402, [pieces.map((p) => flatPts2(p))]) as Float64Array[];
  cases++;
  rings += want.length;
  check(got.length === want.length, `stitchRings round ${round}: ${got.length} rings against ${want.length}`);
  for (let r = 0; r < Math.min(got.length, want.length); r++) {
    check(diffNums(got[r], want[r]) === null, `stitchRings round ${round} ring ${r}: ${diffNums(got[r], want[r])}`);
  }
  const routed = stitchRings(pieces).map(flat);
  check(routed.length === want.length && routed.every((r, i) => diffNums(r, want[i]) === null), `stitchRings routed round ${round}`);
}

// ringsWithHoles
for (let round = 0; round < 260; round++) {
  const U = [1, 5, 40, 250, 600][round % 5];
  const outers: Pt[][] = [];
  for (let k = 0; k < Math.floor(rand() * 4); k++) outers.push(polygonAt(between(-U, U), between(-U, U), U * between(0.5, 3)));
  const inners: Pt[][] = [];
  for (let k = 0; k < Math.floor(rand() * 6); k++) {
    const inner = polygonAt(between(-2 * U, 2 * U), between(-2 * U, 2 * U), U * between(0.05, 1));
    if (inner.length) inners.push(inner);
  }
  const want = ringsWithHolesTs(outers, inners);
  const got = wasm.strict(5403, [outers.map((r) => flatPts2(r)), inners.map((r) => flatPts2(r))]) as [Float64Array, Float64Array[]][];
  cases++;
  rings += outers.length;
  holes += want.reduce((n, w) => n + w.holes.length, 0);
  check(got.length === want.length, `ringsWithHoles round ${round}: ${got.length} outers against ${want.length}`);
  for (let i = 0; i < Math.min(got.length, want.length); i++) {
    check(diffNums(got[i][0], flat(want[i].outer)) === null, `ringsWithHoles round ${round} outer ${i}`);
    check(got[i][1].length === want[i].holes.length, `ringsWithHoles round ${round} outer ${i}: ${got[i][1].length} holes against ${want[i].holes.length}`);
    for (let h = 0; h < Math.min(got[i][1].length, want[i].holes.length); h++) {
      check(diffNums(got[i][1][h], flat(want[i].holes[h])) === null, `ringsWithHoles round ${round} outer ${i} hole ${h}`);
    }
  }
  const routed = ringsWithHoles(outers, inners);
  check(
    routed.length === want.length && routed.every((r, i) => diffNums(flat(r.outer), flat(want[i].outer)) === null && r.holes.length === want[i].holes.length),
    `ringsWithHoles routed round ${round}`,
  );
}

// degenerate inputs
function outcome<T>(fn: () => T): string {
  try {
    return `value ${JSON.stringify(fn())}`;
  } catch (e) {
    return `threw ${(e as Error).name}`;
  }
}
const degenerate: [string, () => void][] = [
  ["polygonCentroid of no corners", () => {
    const got = wasm.strict(5401, [flatPts2([])]) as Float64Array;
    check(diffNums(got, [0, 0]) === null, "no corners: the origin");
  }],
  ["polygonCentroid of a line", () => {
    const line: Pt[] = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const want = polygonCentroidTs(line);
    const got = wasm.strict(5401, [flatPts2(line)]) as Float64Array;
    check(diffNums(got, [want.x, want.y]) === null, "a line's mean");
  }],
  ["stitchRings of nothing", () => {
    const got = wasm.strict(5402, [[]]) as Float64Array[];
    check(got.length === 0, "no pieces, no rings");
  }],
  ["stitchRings of a two-corner piece", () => {
    const pieces = [[{ x: 0, y: 0 }, { x: 1, y: 1 }]];
    check(stitchRingsTs(pieces).length === 0 && (wasm.strict(5402, [pieces.map((p) => flatPts2(p))]) as Float64Array[]).length === 0, "a two-corner piece closes nothing");
  }],
  ["ringsWithHoles with no outers", () => {
    const got = wasm.strict(5403, [[], [flatPts2([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 1 }])]]) as unknown[];
    check(got.length === 0, "no outers, no holes");
  }],
  ["ringsWithHoles of an inner with no corner", () => {
    const outers: Pt[][] = [[{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }]];
    const inners: Pt[][] = [[]];
    const want = outcome(() => ringsWithHolesTs(outers, inners));
    const routed = outcome(() => ringsWithHoles(outers, inners));
    check(want === routed, `an inner with no corner: ${routed} against ${want}`);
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

// timing: a 2,000-corner polygon's centre; 300 pieces stitched into rings; 40 outers with 200 inners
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
const big: Pt[] = Array.from({ length: 2000 }, (_, i) => ({ x: 1000 * Math.cos((2 * Math.PI * i) / 2000) + (i % 7), y: 1000 * Math.sin((2 * Math.PI * i) / 2000) }));
const tsC = timed("polygonCentroid 2,000 corners, TypeScript", () => polygonCentroidTs(big), 5);
const modC = timed("polygonCentroid 2,000 corners, module", () => wasm.strict(5401, [flatPts2(big)]), 5);
const bigPieces = piecesOf(0, 0, 1000);
const manyPieces: Pt[][] = [];
for (let i = 0; i < 300; i++) manyPieces.push(...piecesOf(i * 3000, 0, 1000));
const tsS = timed("stitchRings 300 loops' pieces, TypeScript", () => stitchRingsTs(manyPieces), 3);
const modS = timed("stitchRings 300 loops' pieces, module", () => wasm.strict(5402, [manyPieces.map((p) => flatPts2(p))]), 3);
const outersBig: Pt[][] = Array.from({ length: 40 }, (_, k) => Array.from({ length: 12 }, (_, i) => ({ x: k * 3000 + 1500 * Math.cos((2 * Math.PI * i) / 12), y: 1500 * Math.sin((2 * Math.PI * i) / 12) })));
const innersBig: Pt[][] = Array.from({ length: 200 }, (_, k) => Array.from({ length: 8 }, (_, i) => ({ x: (k % 40) * 3000 + 300 * Math.cos((2 * Math.PI * i) / 8), y: 300 * Math.sin((2 * Math.PI * i) / 8) })));
const tsR = timed("ringsWithHoles 40 outers, 200 inners, TypeScript", () => ringsWithHolesTs(outersBig, innersBig), 3);
const modR = timed("ringsWithHoles 40 outers, 200 inners, module", () => wasm.strict(5403, [outersBig.map((r) => flatPts2(r)), innersBig.map((r) => flatPts2(r))]), 3);
console.log(`times: polygonCentroid ${(tsC / modC).toFixed(2)}x, stitchRings ${(tsS / modS).toFixed(2)}x, ringsWithHoles ${(tsR / modR).toFixed(2)}x (TypeScript over module)`);
void bigPieces;

console.log(
  failures === 0
    ? `all checks passed (${cases} cases: ${centroids} centroids, ${rings} rings or outers, ${holes} holes)`
    : `${failures} FAILED`,
);
process.exit(failures === 0 ? 0 : 1);
