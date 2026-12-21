// Checks geom.wasm's placeFaces for every cell (../rust/src/surface.rs, module 9, op 916) against surfaceArrayShapes.ts's
// placeFacesCopiesTs (the per-cell itemMapper walk): the same copies to the bit, on seeded made-up surfaces (heightfields,
// flat plates, open soups, a one-triangle and a degenerate item), seeded array options (count and distance modes,
// rotations, scale Z, flip, the two edge kinds) and items with flip on. Each case compares the module's own answer
// (wasm.strict, so a module that is not in use fails here) and the routed placeFacesCopies with the TypeScript.
// Then times the TypeScript against the module on a realistic array. Run from web/:
//   npx tsx packages/geom/src/surfaceArrayPlaceWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import * as S from "./surfaceArrayShapes.ts";

let failures = 0;
let cases = 0;
let copiesCompared = 0;
let flippedCases = 0;
let skipped = 0;
function fail(what: string): void {
  console.log(`FAIL ${what}`);
  failures++;
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
if (!wasm.inUse()) fail(`geom.wasm starts (${bytes.length} bytes)`);

function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Whether two lists of copies agree to the bit, copy by copy, number by number. */
function same(a: number[][], b: ArrayLike<number>[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((copy, c) => copy.length === b[c].length && copy.every((v, i) => Object.is(v, b[c][i])));
}

/** A heightfield of nx by ny cells, two triangles each, with some turned over. */
function heightfield(rnd: () => number, nx: number, ny: number, size: number, amp: number): number[] {
  const z: number[][] = [];
  for (let i = 0; i <= nx; i++) z.push(Array.from({ length: ny + 1 }, () => amp * rnd()));
  const p = (i: number, j: number): number[] => [(i * size) / nx, (j * size) / ny, z[i][j]];
  const out: number[] = [];
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const quad = [
        [p(i, j), p(i + 1, j), p(i + 1, j + 1)],
        [p(i, j), p(i + 1, j + 1), p(i, j + 1)],
      ];
      for (const t of quad) {
        const tri = rnd() < 0.2 ? [t[0], t[2], t[1]] : t;
        for (const q of tri) out.push(...q);
      }
    }
  }
  return out;
}

/** Random triangles in a box, some of them degenerate. */
function soup(rnd: () => number, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) out.push(rnd() * 100 - 50, rnd() * 100 - 50, rnd() * 30);
  }
  if (n > 2 && rnd() < 0.5) out.splice(9, 9, ...out.slice(0, 9)); // a repeated triangle
  return out;
}

/** The module's answer for one item, cut into copies the way the TypeScript gives them. */
function moduleCopies(base: S.BaseSurface, layout: S.ArrayLayout, box: S.ItemBox, o: S.ArrayOptions, tris: number[]): number[][] {
  const args = [
    ...S.baseWire(base),
    Float64Array.from(tris),
    Float64Array.from(layout.cells.flatMap((c) => [c.at[0], c.at[1]])),
    Float64Array.from([box.x0, box.y0, box.z0, box.x1, box.y1]),
    Float64Array.from([layout.sizeX, layout.sizeY, o.scaleZ ? 1 : 0, o.rotation, o.flip ? 1 : 0]),
  ];
  const flat = wasm.strict(916, args) as ArrayLike<number>;
  const n = Math.floor(tris.length / 3) * 3;
  return layout.cells.map((_, c) => Array.from(Array.prototype.slice.call(flat, c * n, (c + 1) * n) as number[]));
}

function checkPlace(what: string, base: S.BaseSurface, layout: S.ArrayLayout, o: S.ArrayOptions, tris: number[]): void {
  cases++;
  const box = S.itemBoxTs([tris]);
  if (!box) {
    skipped++;
    return;
  }
  const ts = S.placeFacesCopiesTs(base, layout, box, o, tris);
  let wa: number[][];
  try {
    wa = moduleCopies(base, layout, box, o, tris);
  } catch (e) {
    fail(`${what}: the module throws: ${String(e)}`);
    return;
  }
  if (!same(ts, wa)) fail(`${what}: module copies differ`);
  if (!same(ts, S.placeFacesCopies(base, layout, box, o, tris))) fail(`${what}: routed placeFacesCopies differs`);
  copiesCompared += ts.length;
  if (o.flip) flippedCases++;
}

const ROTATIONS = [0, 30, -45, 90, 217.5, 360];
for (let seed = 1; seed <= 40; seed++) {
  const rnd = prng(seed);
  const nx = 2 + Math.floor(rnd() * 5);
  const ny = 2 + Math.floor(rnd() * 5);
  const size = 50 + rnd() * 350;
  const amp = rnd() < 0.3 ? 0 : rnd() * 80;
  const tris = seed % 5 === 0 ? soup(rnd, 1 + Math.floor(rnd() * 12)) : heightfield(rnd, nx, ny, size, amp);
  const base = S.baseSurfaceTs(tris);
  if (typeof base === "string") {
    skipped++;
    continue;
  }
  const items = [heightfield(rnd, 2, 2, 20 + rnd() * 30, 10), soup(rnd, 1 + Math.floor(rnd() * 6)), [0, 0, 0, 10, 0, 0, 0, 10, 0], [0, 0, 5, 0, 0, 5, 0, 0, 5], []];
  for (let k = 0; k < 4; k++) {
    const o: S.ArrayOptions = {
      ...S.newArrayOptions(),
      originX: rnd() * 40 - 20,
      originY: rnd() * 40 - 20,
      rotation: ROTATIONS[Math.floor(rnd() * ROTATIONS.length)],
      modeX: rnd() < 0.5 ? "count" : "distance",
      modeY: rnd() < 0.5 ? "count" : "distance",
      countX: 1 + Math.floor(rnd() * 4),
      countY: 1 + Math.floor(rnd() * 4),
      distanceX: 5 + rnd() * 60,
      distanceY: 5 + rnd() * 60,
      offsetX: rnd() * 10,
      offsetY: rnd() * 10,
      shiftX: rnd() < 0.3 ? 0 : rnd() * 8,
      shiftY: rnd() < 0.3 ? 0 : rnd() * 8,
      edge: (["overlap", "omit", "trim"] as const)[Math.floor(rnd() * 3)],
      scaleZ: rnd() < 0.5,
      flip: rnd() < 0.5,
    };
    const layout = S.arrayLayoutTs(base, o);
    if (typeof layout === "string") {
      skipped++;
      continue;
    }
    items.forEach((item, i) => checkPlace(`seed ${seed} options ${k} item ${i}`, base, layout, o, item));
  }
}

// flat plate, flipped and scaled, with the cells of a long row
{
  const plate = heightfield(prng(3), 1, 1, 100, 0);
  const base = S.baseSurfaceTs(plate);
  if (typeof base === "string") fail("flat plate has a base");
  else {
    const o: S.ArrayOptions = { ...S.newArrayOptions(), countX: 6, countY: 2, distanceX: 12, distanceY: 9, flip: true, scaleZ: true, rotation: 33 };
    const layout = S.arrayLayoutTs(base, o);
    if (typeof layout === "string") fail("flat plate lays out");
    else checkPlace("flat plate, flipped, scaled", base, layout, o, soup(prng(4), 7));
  }
}

// timings: a realistic array of a 60 by 60 surface, an item of 40 triangles
const bigTris = heightfield(prng(77), 60, 60, 6000, 200);
const bigBase = S.baseSurfaceTs(bigTris) as S.BaseSurface;
const bigOptions: S.ArrayOptions = { ...S.newArrayOptions(), countX: 30, countY: 30, distanceX: 60, distanceY: 60, scaleZ: true, flip: true, edge: "overlap" };
const bigLayout = S.arrayLayoutTs(bigBase, bigOptions) as S.ArrayLayout;
const bigItem = soup(prng(12), 40);
const bigBox = S.itemBoxTs([bigItem]) as S.ItemBox;

function best(f: () => unknown): number {
  let m = Infinity;
  for (let r = 0; r < 5; r++) {
    const t = performance.now();
    f();
    m = Math.min(m, performance.now() - t);
  }
  return m;
}
const tsMs = best(() => S.placeFacesCopiesTs(bigBase, bigLayout, bigBox, bigOptions, bigItem));
const modMs = best(() => S.placeFacesCopies(bigBase, bigLayout, bigBox, bigOptions, bigItem));
console.log(`surfaceArray place check: ${cases} cases, ${copiesCompared} copies compared (${flippedCases} cases with flip), ${skipped} skipped, ${failures} failures`);
console.log(`timing (best of 5, warm): ${bigLayout.cells.length} cells of a 40-triangle item: TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms`);
if (failures) process.exit(1);
