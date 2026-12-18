// Checks site.wasm (the Rust in ../rust, module 2: terrain.rs, ops 201 to 204) against terrain.ts's TypeScript bodies
// (decodeTerrariumTs, sampleGridTs, contoursTs, simplifyContourTs): the same values to the bit, on seeded made-up terrarium
// tiles (every byte, and tiles with a missing neighbour), mosaics sampled at pixels inside, on the edge and outside,
// grids with holes (NaN and infinite cells) and flat grids, and polylines (open and closed, repeated points, collinear,
// tolerances of 0 to 5). Then times the TypeScript against the module on a 256 x 256 tile and its contours. Run from web/:
//   npx tsx packages/site/src/terrainWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure site.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import type { Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";
import { TILE_PX } from "./geo.ts";
import { flatPts2 } from "./siteModelShapes.ts";
import { contoursTs, decodeTerrariumTs, Mosaic, sampleGridTs, simplifyContourTs } from "./terrain.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two values the same to the bit (NaN and -0 included), typed arrays, arrays and objects with the same keys in order. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === "number" && typeof b === "number") return Object.is(a, b);
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b;
  if (ArrayBuffer.isView(a) || ArrayBuffer.isView(b)) {
    if (a.constructor !== b.constructor) return false;
    const x = a as unknown as ArrayLike<number>;
    const y = b as unknown as ArrayLike<number>;
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!Object.is(x[i], y[i])) return false;
    return true;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length || ka.some((k, i) => k !== kb[i])) return false;
  return ka.every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const HANDED: symbol = Symbol("handed");
/** A strict call's answer, or HANDED when the module hands its input to the TypeScript. */
function strictOr(op: number, input: unknown[]): unknown {
  try {
    return wasm.strict(op, input);
  } catch {
    return HANDED;
  }
}

/** A made-up terrarium tile's bytes: every byte random, or a smooth ramp. */
function tileBytes(rand: () => number, ramp: boolean): Uint8Array {
  const out = new Uint8Array(TILE_PX * TILE_PX * 4);
  for (let i = 0; i < out.length; i++) {
    out[i] = ramp ? (i >> 2) % 256 : Math.floor(rand() * 256);
  }
  return out;
}

for (let seed = 1; seed <= 40; seed++) {
  const rand = prng(seed * 6121);
  // decodeTerrarium: a whole tile, a short one, and one of a length that is not a whole pixel
  const full = tileBytes(rand, seed % 2 === 0);
  const lengths = [full, full.subarray(0, 4 * (1 + Math.floor(rand() * 500))), full.subarray(0, full.length - 3)];
  for (const b of lengths) {
    const want = decodeTerrariumTs(b);
    const got = strictOr(201, [b]);
    check(got !== HANDED && same(got, want), `decodeTerrarium seed ${seed} length ${b.length}`);
    cases++;
    if (want.length) nonEmpty++;
  }

  // sampleGrid: a mosaic of 2 x 2 tiles, one of them missing (NaN), sampled at pixels inside, on the edge and outside
  const zoom = 12;
  const tx0 = 1000 + Math.floor(rand() * 10);
  const ty0 = 1500 + Math.floor(rand() * 10);
  const mosaic = new Mosaic(zoom, tx0, ty0, 2, 2);
  for (let r = 0; r < 2; r++) {
    for (let c = 0; c < 2; c++) {
      if (seed % 5 === 0 && r === 1 && c === 1) continue;
      const h = new Float32Array(TILE_PX * TILE_PX);
      for (let i = 0; i < h.length; i++) h[i] = (rand() - 0.3) * 900;
      mosaic.setTile(tx0 + c, ty0 + r, h);
    }
  }
  const nx = 2 + Math.floor(rand() * 40);
  const ny = 2 + Math.floor(rand() * 40);
  const spanX = mosaic.width;
  const spanY = mosaic.height;
  const pixelAt = (i: number, j: number): { px: number; py: number } => ({
    px: tx0 * TILE_PX - 40 + (i / (nx - 1)) * (spanX + 80) + (seed % 3 === 0 ? rand() * 0.5 : 0),
    py: ty0 * TILE_PX - 40 + (j / (ny - 1)) * (spanY + 80),
  });
  const pxs = new Float64Array(nx * ny);
  const pys = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const p = pixelAt(i, j);
      pxs[j * nx + i] = p.px;
      pys[j * nx + i] = p.py;
    }
  }
  const want = sampleGridTs(mosaic, nx, ny, (i, j) => ({ px: pxs[j * nx + i], py: pys[j * nx + i] }));
  const got = strictOr(202, [mosaic.data, mosaic.width, mosaic.height, mosaic.tx0 * TILE_PX, mosaic.ty0 * TILE_PX, pxs, pys]);
  check(got !== HANDED && same(got, want), `sampleGrid seed ${seed} ${nx}x${ny}`);
  cases++;
  if (want.some((v) => Number.isFinite(v))) nonEmpty++;

  // contours: grids of made-up heights, with holes on some seeds, and the intervals a site uses
  const gx = 2 + Math.floor(rand() * 50);
  const gy = 2 + Math.floor(rand() * 50);
  const grid = new Float32Array(gx * gy);
  for (let j = 0; j < gy; j++) {
    for (let i = 0; i < gx; i++) {
      let z = Math.sin(i / 5) * 40 + Math.cos(j / 7) * 30 + rand() * (seed % 4 === 0 ? 20 : 2);
      if (seed % 6 === 0 && rand() < 0.1) z = Number.NaN;
      if (seed % 9 === 0 && rand() < 0.02) z = Number.POSITIVE_INFINITY;
      if (seed % 7 === 0) z = 12.5; // flat
      grid[j * gx + i] = z;
    }
  }
  for (const interval of [1, 2.5, 5, 10, 0]) {
    const wantC = contoursTs(grid, gx, gy, interval);
    const gotC = strictOr(203, [grid, gx, gy, interval]);
    check(gotC !== HANDED && same(gotC, wantC), `contours seed ${seed} interval ${interval}`);
    cases++;
    if (wantC.length) nonEmpty++;
  }

  // simplifyContour: open and closed polylines, repeated points, collinear runs, tolerances from 0 to 5
  const n = 2 + Math.floor(rand() * 120);
  const line: Pt[] = [];
  for (let i = 0; i < n; i++) {
    if (seed % 4 === 0 && i > 0 && rand() < 0.3) {
      line.push({ ...line[line.length - 1] });
      continue;
    }
    line.push({ x: i * (seed % 3 === 0 ? 1 : 0.5), y: seed % 5 === 0 ? i * 2 : Math.sin(i / 3) * 10 + rand() * 2 });
  }
  for (const closed of [false, true]) {
    for (const tol of [0, 0.3, 1, 5]) {
      const wantS = simplifyContourTs(line, closed, tol);
      const gotS = strictOr(204, [flatPts2(line), closed, tol]);
      check(gotS !== HANDED && same(gotS, wantS), `simplifyContour seed ${seed} closed ${closed} tol ${tol}`);
      cases++;
      if (wantS.length) nonEmpty++;
    }
  }
}

// timings: a 256 x 256 tile decoded, and the contours of its heights at a 1 m interval
{
  const rand = prng(777);
  // a smooth tile: red 128 (so the metres are green's 0 to 255), green a slope across the tile
  const tile = new Uint8Array(TILE_PX * TILE_PX * 4);
  for (let p = 0; p < TILE_PX * TILE_PX; p++) {
    tile[4 * p] = 128;
    tile[4 * p + 1] = Math.floor(((p % TILE_PX) + Math.floor(p / TILE_PX)) / 2) % 256;
    tile[4 * p + 2] = Math.floor(rand() * 256);
    tile[4 * p + 3] = 255;
  }
  const time = (f: () => unknown): number => {
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsDec = time(() => decodeTerrariumTs(tile));
  const modDec = time(() => wasm.strict(201, [tile]));
  console.log(`timing decodeTerrarium 256 x 256: TS ${tsDec.toFixed(2)} ms, module ${modDec.toFixed(2)} ms`);
  const heights = decodeTerrariumTs(tile);
  const tsCon = time(() => contoursTs(heights, TILE_PX, TILE_PX, 1));
  const modCon = time(() => wasm.strict(203, [heights, TILE_PX, TILE_PX, 1]));
  console.log(`timing contours 256 x 256 at 1 m: TS ${tsCon.toFixed(2)} ms, module ${modCon.toFixed(2)} ms`);
}

console.log(`terrain: ${cases} cases, ${nonEmpty} non-empty`);
if (failures) {
  console.log(`${failures} failure(s)`);
  process.exit(1);
}
console.log("terrain wasm ok");
