// Checks geom.wasm (rust/src/render_build.rs, module 86, ops 8601 to 8604) against the TypeScript bodies of renderBuild.ts
// (compactCopyTs, libraryAttributesTs, isSlopingTs, trianglesRunTs) on 1,000 seeded made-up inputs per op: indexed and
// unindexed copies (Uint16 and Uint32 indexes), empty and one-triangle meshes, degenerate triangles (repeated corners,
// collinear corners), counts that are not whole triangles, UVs shorter than the corners, huge and tiny coordinates,
// rotated, scaled and perspective-ish matrices, and sloping and flat footprints. The routed exports run with the module
// strictly (a trap or a hand-off throws here, not a fall back). Values are compared bit for bit (Object.is). It then
// times both bodies on a made-up million-triangle scene (best of three, warm).
// Run from web/:
//   npx tsx packages/geom/src/renderBuildWasm.check.ts </dev/null
// `npx tsx scripts/rust.ts check` makes sure geom.wasm was built from the Rust as it is.

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  compactCopy,
  compactCopyTs,
  isSlopingTs,
  libraryAttributesOf,
  libraryAttributesTs,
  runsOfTriangles,
  slopingOf,
  trianglesRunTs,
  type FootprintBox,
  type SlopePart,
  type SlopeRule,
} from "./renderBuild.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) {
    console.log(`FAIL ${what}`);
    failures++;
  }
}

const bytes = readFileSync(new URL("../geom.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), "geom.wasm starts");
console.log(`geom.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

// every call the routed exports make goes to the module strictly: a hand-off or a trap throws
const callWasm = wasm as unknown as { call: (op: number, input: unknown) => unknown; strict: (op: number, input: unknown) => unknown };
callWasm.call = (op, input) => callWasm.strict(op, input);

/** A seeded generator (a 32-bit LCG): the same cases every run. */
function generator(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

const SCALES = [1, 1e3, 1e6, 1e-20, 1e30];

function f32s(rnd: () => number, n: number, scale: number): Float32Array {
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.fround((rnd() * 2 - 1) * scale);
  return a;
}

/** Copies some corners over others so that triangles repeat corners (degenerate) and lie on a line. */
function degenerate(rnd: () => number, a: Float32Array, corners: number): void {
  if (corners < 2 || rnd() > 0.25) return;
  for (let t = 0; t + 2 < corners; t += 3) {
    if (rnd() < 0.5) {
      for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) a[3 * (t + c) + k] = a[3 * t + k];
    }
  }
}

function sameArray(a: ArrayLike<number> | null, b: ArrayLike<number> | null): boolean {
  if (a === null || b === null) return a === b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

// ---- 8601: compactCopy ------------------------------------------------------------------------------------------
{
  const rnd = generator(8601);
  let nonEmpty = 0;
  for (let c = 0; c < 1000; c++) {
    const scale = SCALES[Math.floor(rnd() * SCALES.length)];
    const verts = Math.floor(rnd() * 60);
    const pos = f32s(rnd, 3 * verts, scale);
    degenerate(rnd, pos, 3 * verts);
    const uv = rnd() < 0.5 ? f32s(rnd, 2 * verts, scale) : null;
    let index: Uint16Array | Uint32Array | null = null;
    let count: number;
    if (rnd() < 0.6) {
      const m = Math.floor(rnd() * 90);
      index = rnd() < 0.5 ? new Uint16Array(m) : new Uint32Array(m);
      for (let i = 0; i < m; i++) index[i] = verts > 0 ? Math.floor(rnd() * verts) : 0;
      count = Math.floor(rnd() * (m + 1));
    } else {
      count = Math.floor(rnd() * (3 * verts + 4));
    }
    const want = compactCopyTs(pos, uv, index, count);
    const got = compactCopy(pos, uv, index, count);
    const ok = sameArray(want.positions, got.positions) && sameArray(want.uvs, got.uvs) && sameArray(want.normals, got.normals);
    check(ok, `8601 compactCopy case ${c} (count ${count}, index ${index ? index.length : "none"})`);
    if (count > 0) nonEmpty++;
  }
  console.log(`8601 compactCopy: 1000 cases, ${nonEmpty} with corners`);
}

// ---- 8602: libraryAttributes ------------------------------------------------------------------------------------
{
  const rnd = generator(8602);
  let withTangents = 0;
  for (let c = 0; c < 1000; c++) {
    const scale = SCALES[Math.floor(rnd() * SCALES.length)];
    const n = Math.floor(rnd() * 40);
    const pos = f32s(rnd, 3 * n, scale);
    degenerate(rnd, pos, 3 * n);
    const ownUvs = rnd() < 0.5;
    const drawn = ownUvs ? f32s(rnd, 2 * n, scale) : null;
    const want = libraryAttributesTs(pos, drawn, ownUvs);
    const got = libraryAttributesOf(pos, drawn, ownUvs);
    const ok = sameArray(want.uvs, got.uvs) && sameArray(want.tangents, got.tangents);
    check(ok, `8602 library case ${c} (corners ${n}, ownUvs ${ownUvs})`);
    if (n >= 3) withTangents++;
  }
  console.log(`8602 library: 1000 cases, ${withTangents} with triangles`);
}

// ---- 8603: sloping ----------------------------------------------------------------------------------------------
{
  const rnd = generator(8603);
  const grids = [1, 2, 3, 8, 16, 48];
  let trueCount = 0;
  for (let c = 0; c < 1000; c++) {
    const scale = SCALES[Math.floor(rnd() * SCALES.length)];
    const parts: SlopePart[] = [];
    const np = 1 + Math.floor(rnd() * 4);
    for (let p = 0; p < np; p++) {
      if (rnd() < 0.1) {
        parts.push({ pos: null, index: null, matrix: null });
        continue;
      }
      const verts = Math.floor(rnd() * 80);
      const pos = f32s(rnd, 3 * verts, scale);
      degenerate(rnd, pos, 3 * verts);
      let index: Uint16Array | Uint32Array | null = null;
      if (rnd() < 0.5) {
        const m = Math.floor(rnd() * 120);
        index = rnd() < 0.5 ? new Uint16Array(m) : new Uint32Array(m);
        for (let i = 0; i < m; i++) index[i] = verts > 0 ? Math.floor(rnd() * verts) : 0;
      }
      let matrix: number[] | null = null;
      if (rnd() < 0.5) {
        const s = 0.5 + rnd() * 2;
        matrix = [s, rnd() * 0.1, 0, 0, 0, s, 0, 0, 0, 0, s, 0, (rnd() * 2 - 1) * scale, (rnd() * 2 - 1) * scale, (rnd() * 2 - 1) * scale, 1];
        if (rnd() < 0.3) {
          // perspective-ish: the w row is not the last row's identity
          matrix[3] = (rnd() * 2 - 1) * 1e-4;
          matrix[7] = (rnd() * 2 - 1) * 1e-4;
          matrix[11] = (rnd() * 2 - 1) * 1e-4;
        }
      }
      parts.push({ pos, index, matrix });
    }
    const minX = (rnd() * 2 - 1) * scale;
    const minY = (rnd() * 2 - 1) * scale;
    const box: FootprintBox = { minX, minY, maxX: minX + rnd() * scale, maxY: minY + rnd() * scale };
    const n = grids[Math.floor(rnd() * grids.length)];
    const rule: SlopeRule = rnd() < 0.7 ? { cover: 0.6, level: 0.4, tolerance: 0.001, toleranceMm: 50 } : { cover: rnd(), level: rnd(), tolerance: rnd() * 0.01, toleranceMm: rnd() * 100 };
    const want = isSlopingTs(parts, box, n, rule);
    const got = slopingOf(parts, box, n, rule);
    check(want === got, `8603 sloping case ${c} (parts ${np}, grid ${n}) TS ${want} module ${got}`);
    if (want) trueCount++;
  }
  console.log(`8603 sloping: 1000 cases, ${trueCount} sloping`);
}

// ---- 8603 again: the grid's paths (the sparse blocks up to 64 cells a side, the cell loop beyond), with NaN corners,
// vertical and flat faces, a box whose maxX is below its minX, and rules set near the level's edge, so the answer turns
// on the cells' lows. 1,000 seeded scenes; the module must agree with the TypeScript on every one.
{
  const rnd = generator(86031);
  const grids = [1, 2, 3, 5, 7, 8, 13, 16, 33, 48, 63, 64, 65, 100];
  let trueCount = 0;
  let falseCount = 0;
  for (let c = 0; c < 1000; c++) {
    const scale = SCALES[Math.floor(rnd() * SCALES.length)];
    const parts: SlopePart[] = [];
    const np = 1 + Math.floor(rnd() * 4);
    for (let p = 0; p < np; p++) {
      const verts = Math.floor(rnd() * 120);
      const pos = f32s(rnd, 3 * verts, scale);
      // a vertical face (x or y shared by its corners) or a flat one (z shared), a few corners NaN
      const shape = rnd();
      for (let v = 0; v < verts; v++) {
        if (shape < 0.15) pos[3 * v] = pos[0];
        else if (shape < 0.3) pos[3 * v + 1] = pos[1];
        else if (shape < 0.45) pos[3 * v + 2] = pos[2];
        if (rnd() < 0.02) pos[3 * v + (Math.floor(rnd() * 3))] = NaN;
      }
      degenerate(rnd, pos, 3 * verts);
      let index: Uint32Array | null = null;
      if (rnd() < 0.5) {
        const m = Math.floor(rnd() * 240);
        index = new Uint32Array(m);
        for (let i = 0; i < m; i++) index[i] = verts > 0 ? Math.floor(rnd() * verts) : 0;
      }
      const matrix = rnd() < 0.3 ? [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, (rnd() * 2 - 1) * scale, 1] : null;
      parts.push({ pos: rnd() < 0.05 ? null : pos, index, matrix });
    }
    const minX = (rnd() * 2 - 1) * scale;
    const minY = (rnd() * 2 - 1) * scale;
    const reversed = rnd() < 0.05;
    const box: FootprintBox = { minX, minY, maxX: reversed ? minX - rnd() * scale : minX + rnd() * scale, maxY: minY + rnd() * scale };
    const n = grids[Math.floor(rnd() * grids.length)];
    // cover small enough that most scenes reach the level test (the cell lows decide the answer), not the cover test
    const rule: SlopeRule = { cover: rnd() * 0.25, level: rnd(), tolerance: rnd() * 0.01, toleranceMm: rnd() * 100 };
    const want = isSlopingTs(parts, box, n, rule);
    const got = slopingOf(parts, box, n, rule);
    check(want === got, `8603 sloping paths case ${c} (parts ${np}, grid ${n}) TS ${want} module ${got}`);
    if (want) trueCount++;
    else falseCount++;
  }
  console.log(`8603 sloping paths: 1000 cases, ${trueCount} sloping, ${falseCount} not`);
}

// ---- 8604: trianglesRun -----------------------------------------------------------------------------------------
{
  const rnd = generator(8604);
  let hits = 0;
  for (let c = 0; c < 1000; c++) {
    const count = Math.floor(rnd() * 60);
    let index: Uint16Array | Uint32Array | null = null;
    if (rnd() < 0.6) {
      index = rnd() < 0.5 ? new Uint16Array(count + Math.floor(rnd() * 4)) : new Uint32Array(count + Math.floor(rnd() * 4));
      for (let i = 0; i < index.length; i++) index[i] = Math.floor(rnd() * 25) * 3 + Math.floor(rnd() * 3);
    }
    const runs = Math.floor(rnd() * 7);
    const starts = new Float64Array(runs);
    const ends = new Float64Array(runs);
    for (let r = 0; r < runs; r++) {
      starts[r] = Math.floor(rnd() * (count / 3 + 3));
      ends[r] = starts[r] + Math.floor(rnd() * 6);
    }
    const want = trianglesRunTs(index, count, starts, ends);
    const got = runsOfTriangles(index, count, starts, ends);
    check(sameArray(want, got), `8604 runs case ${c} (count ${count}, runs ${runs})`);
    for (const v of want) if (v >= 0) hits++;
  }
  console.log(`8604 runs: 1000 cases, ${hits} triangles in a run`);
}

// ---- timing: a made-up million-triangle scene, TypeScript against the module ----------------------------------
{
  const rnd = generator(7);
  const tris = 1_000_000;
  const pos = f32s(rnd, 9 * tris, 1000);
  const uv = f32s(rnd, 6 * tris, 1000);
  const index = new Uint32Array(3 * tris);
  for (let i = 0; i < index.length; i++) index[i] = i;
  const starts = new Float64Array(1000);
  const ends = new Float64Array(1000);
  for (let r = 0; r < 1000; r++) {
    starts[r] = r * 1000;
    ends[r] = (r + 1) * 1000;
  }
  const best = (f: () => unknown): number => {
    let b = Infinity;
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      f();
      b = Math.min(b, performance.now() - t0);
    }
    return b;
  };
  const row = (name: string, ts: () => unknown, mod: () => unknown) => {
    const a = best(ts);
    const b = best(mod);
    console.log(`time ${name}: TS ${a.toFixed(1)} ms, module ${b.toFixed(1)} ms`);
  };
  row("compact copy + normals (3,000,000 corners, index)", () => compactCopyTs(pos, uv, index, 3 * tris), () => compactCopy(pos, uv, index, 3 * tris));
  row("libraryAttributes (3,000,000 corners)", () => libraryAttributesTs(pos, uv, true), () => libraryAttributesOf(pos, uv, true));
  row("trianglesRun (1,000,000 triangles, 1,000 runs)", () => trianglesRunTs(index, 3 * tris, starts, ends), () => runsOfTriangles(index, 3 * tris, starts, ends));
  const parts: SlopePart[] = [{ pos, index: null, matrix: null }];
  const box: FootprintBox = { minX: -1000, minY: -1000, maxX: 1000, maxY: 1000 };
  const rule: SlopeRule = { cover: 0.6, level: 0.4, tolerance: 0.001, toleranceMm: 50 };
  row("sloping (3,000,000 corners)", () => isSlopingTs(parts, box, 48, rule), () => slopingOf(parts, box, 48, rule));
}

if (failures === 0) console.log("all checks passed");
else console.log(`${failures} failures`);
process.exitCode = failures === 0 ? 0 : 1;
