// Checks vwx.wasm's op 918 (rust/src/edit_section.rs, contourAt) against contours.ts's contourAtTs, to the bit: seeded
// made-up triangle lists of boxes, spheres, grids and soups; planes through vertices, along edges and across them, at
// NaN and at infinities; closed chains (boxes, spheres), open chains (grids, open meshes, soups); every axis. Then the time
// of both sides on a 1,000,000-triangle list. Run from web/:
//   node --expose-gc --import tsx packages/vwx/src/contoursWasm.check.ts </dev/null
// (CONTOURS_ROUNDS, default 1,200; CONTOURS_BIG, the triangles of the timed list, default 1,000,000.)

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { differ, HandedToTypeScript } from "@rodeo.build/format";
import { contourAt, contourAtTs, type Axis, type Contour } from "./contours.ts";
import { rng } from "./vwxMarionette.fixtures.ts";
import { wasm } from "./wasm.ts";

const MODULE_PATH = fileURLToPath(new URL("../vwx.wasm", import.meta.url));
await wasm.use(readFileSync(MODULE_PATH));
if (!wasm.inUse()) throw new Error("vwx.wasm did not start");
const ROUNDS = Number(process.env.CONTOURS_ROUNDS ?? 1200);
const BIG = Number(process.env.CONTOURS_BIG ?? 1000000);

let failures = 0;
const shown: string[] = [];
const counts = { compared: 0, nonEmpty: 0, closed: 0, open: 0, handedOver: 0 };

const rnd = rng(0xc0a70e5);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rnd() * list.length)]!;
const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1));

/** the module's chains with their points as Float64Arrays (a small list can decode as a plain array) */
function normalTyped(got: unknown): unknown {
  return Array.isArray(got) ? got.map((c: { points: ArrayLike<number>; closed: boolean }) => ({ points: Float64Array.from(c.points), closed: c.closed })) : got;
}

/** the TypeScript's chains as the module returns them (typed points) */
function typed(chains: Contour[]): unknown {
  return chains.map((c) => ({ points: Float64Array.from(c.points), closed: c.closed }));
}

function compare(tris: ArrayLike<number>, axis: Axis, at: number, label: string): void {
  counts.compared++;
  const want = contourAtTs(tris, axis, at);
  if (want.length) counts.nonEmpty++;
  for (const c of want) if (c.closed) counts.closed++;
  for (const c of want) if (!c.closed) counts.open++;
  let got: unknown;
  try {
    got = wasm.strict(918, [tris, axis, at]);
  } catch (e) {
    if (e instanceof HandedToTypeScript) {
      counts.handedOver++;
      return;
    }
    got = { err: (e as Error).message };
  }
  const d = differ(normalTyped(got), typed(want));
  if (d) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: ${d}`);
    return;
  }
  // the routed function, as the editor calls it
  const routed = contourAt(tris, axis, at);
  const dr = differ(routed, want);
  if (dr) {
    failures++;
    if (shown.length < 40) shown.push(`${label}: routed ${dr}`);
  }
}

/** a box of the given corners, twelve triangles, closed */
function boxTris(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): number[] {
  const c = (i: number): number[] => [i & 1 ? x1 : x0, i & 2 ? y1 : y0, i & 4 ? z1 : z0];
  const quads = [
    [0, 2, 3, 1],
    [4, 5, 7, 6],
    [0, 1, 5, 4],
    [2, 6, 7, 3],
    [0, 4, 6, 2],
    [1, 3, 7, 5],
  ];
  const out: number[] = [];
  for (const [a, b, cc, d] of quads) for (const t of [[a, b, cc], [a, cc, d]]) for (const i of t) out.push(...c(i));
  return out;
}

/** a grid of nx by ny quads in the plane z = z0 with a bump at random, two triangles a quad */
function gridTris(nx: number, ny: number, s: number, z0: number): number[] {
  const out: number[] = [];
  const h = (i: number, j: number): number[] => [i * s, j * s, z0 + (rnd() < 0.3 ? s * int(0, 2) : 0)];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (rnd() < 0.08) continue; // an open border
      out.push(...h(i, j), ...h(i + 1, j), ...h(i + 1, j + 1), ...h(i, j), ...h(i + 1, j + 1), ...h(i, j + 1));
    }
  return out;
}

/** a sphere (rings by segments) of random radius, closed */
function sphereTris(rings: number, seg: number, r: number, cx: number, cy: number, cz: number): number[] {
  const p = (ph: number, th: number): number[] => [cx + r * Math.sin(ph) * Math.cos(th), cy + r * Math.sin(ph) * Math.sin(th), cz + r * Math.cos(ph)];
  const out: number[] = [];
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < seg; j++) {
      const p0 = (Math.PI * i) / rings;
      const p1 = (Math.PI * (i + 1)) / rings;
      const t0 = (2 * Math.PI * j) / seg;
      const t1 = (2 * Math.PI * (j + 1)) / seg;
      out.push(...p(p0, t0), ...p(p1, t0), ...p(p1, t1), ...p(p0, t0), ...p(p1, t1), ...p(p0, t1));
    }
  return out;
}

/** a soup of random triangles on a small lattice, so corners sit on planes and on each other's edges */
function soupTris(n: number, lattice: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) for (let k = 0; k < 9; k++) out.push(int(0, lattice) * pick([0.5, 1, 2]));
  return out;
}

/** a triangle list of one of the kinds, moved and scaled, with a degenerate or two */
function randomTris(): number[] {
  const kind = pick(["box", "sphere", "grid", "soup", "boxes"]);
  let t: number[];
  if (kind === "box") t = boxTris(-rnd() * 500, -rnd() * 500, -rnd() * 500, rnd() * 500, rnd() * 500, rnd() * 500);
  else if (kind === "sphere") t = sphereTris(int(3, 8), int(3, 8), pick([1, 50, 1000]), 0, 0, 0);
  else if (kind === "grid") t = gridTris(int(1, 7), int(1, 7), pick([1, 10, 0.25]), pick([0, 3]));
  else if (kind === "boxes") t = [...boxTris(-100, -100, -100, 0, 0, 0), ...boxTris(100, 100, 100, 300, 300, 300)];
  else t = soupTris(int(0, 40), pick([4, 10, 20]));
  if (rnd() < 0.2) t.push(...Array.from({ length: 9 }, () => (rnd() - 0.5) * 20));
  if (rnd() < 0.1) t.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
  return t;
}

/** a plane's offset: through a vertex, along an edge, between, or NaN or infinite */
function offsetOf(t: number[], axis: number): number {
  const x = rnd();
  if (x < 0.4 && t.length >= 9) return t[int(0, t.length / 3 - 1) * 3 + axis];
  if (x < 0.55 && t.length >= 18) {
    // along an edge: two vertices at the same coordinate on the axis
    const i = int(0, t.length / 3 - 1) * 3;
    return t[i + axis];
  }
  if (x < 0.65) return NaN;
  if (x < 0.7) return pick([Infinity, -Infinity]);
  if (x < 0.8 && t.length) return (Math.min(...t.filter((_, i) => i % 3 === axis)) + Math.max(...t.filter((_, i) => i % 3 === axis))) / 2;
  return (rnd() - 0.5) * 600;
}

for (let round = 0; round < ROUNDS; round++) {
  const tris = randomTris();
  const axis = int(0, 2) as Axis;
  compare(tris, axis, offsetOf(tris, axis), `round ${round} axis ${axis}`);
  if (round % 3 === 0) compare(tris, axis, offsetOf(tris, axis), `round ${round} again axis ${axis}`);
}
// a few made-up lists in the typed kind the editor passes
for (let round = 0; round < 60; round++) {
  const tris = Float64Array.from(randomTris());
  compare(tris, int(0, 2) as Axis, offsetOf(Array.from(tris), int(0, 2)), `typed round ${round}`);
}
compare([], 0, 0, "no triangles");
compare([0, 0, 0, 1, 0, 0, 0, 1, 0], 2, 0, "one flat triangle on its plane");
compare([0, 0, -1, 1, 0, 1, 0, 1, 0], 2, 0, "one triangle through the plane");

console.log(`contours: ${counts.compared} comparisons, ${counts.nonEmpty} with chains (${counts.closed} closed, ${counts.open} open chains), ${counts.handedOver} handed over`);
for (const s of shown) console.log(`  ${s}`);

// the time: a 1,000,000-triangle list (a 707 x 707 grid of 2 triangles per cell, in the plane z = 0, with its middle cut
// by a plane across x), warm best of three, and the first call of the module
const side = Math.round(Math.sqrt(BIG / 2));
const big = gridTris(side, side, 1, 0);
const bigTris = Float64Array.from(big);
const cut = side / 2;
const timeOf = (f: () => unknown): number => {
  const a = performance.now();
  f();
  return performance.now() - a;
};
const tsFirst = timeOf(() => contourAtTs(bigTris, 0, cut));
const tsWarm = Math.min(...[0, 1, 2].map(() => timeOf(() => contourAtTs(bigTris, 0, cut))));
const modFirst = timeOf(() => contourAt(bigTris, 0, cut));
const modWarm = Math.min(...[0, 1, 2].map(() => timeOf(() => contourAt(bigTris, 0, cut))));
console.log(`timed list ${big.length / 9} triangles, plane x = ${cut}: TypeScript first ${tsFirst.toFixed(1)} ms, warm ${tsWarm.toFixed(1)} ms; module first ${modFirst.toFixed(1)} ms, warm ${modWarm.toFixed(1)} ms`);

console.log(failures ? `FAILED: ${failures} differences` : "contours check passed");
if (failures) process.exitCode = 1;
