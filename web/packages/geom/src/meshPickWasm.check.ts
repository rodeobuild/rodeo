// Checks geom.wasm's meshPick (../rust/src/mesh_pick.rs, module 40, op 4001 gatherSelection) against meshPick.ts's
// gatherSelectionTs: the same values to the bit (NaN and -0 included) and in the same order, on seeded made-up merged
// meshes and run lists: empty runs, single triangles, overlapping picks, many objects and parts, hidden and shown
// objects, out-of-range objects and parts, runs past a group's end, NaN positions, and caps reached and not. Every
// comparison goes through wasm.strict, so a hand-off or a trap fails it. Then times a 1,000,000-triangle selection,
// TypeScript against the module (best of three, warm). Run from web/:
//   npx tsx packages/geom/src/meshPickWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  cornersMatch,
  cornersMatchTs,
  gatherSelection,
  gatherSelectionTs,
  objectCorners,
  objectCornersTs,
  selectionArgs,
  worldArgs,
  type PickState,
  type RunSet,
  type WorldSet,
} from "./meshPick.ts";

let failures = 0;
let cases = 0;
let nonEmpty = 0;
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

/** Two arrays of numbers the same to the bit (NaN and -0 included), in the same order. */
function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** Runs: 4 numbers a run (object, part, start, end), with empty, single-triangle, overlapping and out-of-range runs. */
function makeRuns(rnd: () => number, triangles: number, objects: number, parts: number, count: number): Int32Array {
  const out = new Int32Array(count * 4);
  for (let r = 0; r < count; r++) {
    const kind = rnd();
    const obj = rnd() < 0.02 ? -1 : rnd() < 0.02 ? objects + 2 : Math.floor(rnd() * objects);
    const part = rnd() < 0.5 ? -1 : rnd() < 0.03 ? parts + 1 : Math.floor(rnd() * parts);
    const start = Math.floor(rnd() * (triangles + 1));
    let length = kind < 0.1 ? 0 : kind < 0.3 ? 1 : Math.floor(rnd() * 60);
    if (triangles > 0 && rnd() < 0.01) length = triangles + 5;
    out.set([obj, part, start, start + length], 4 * r);
  }
  return out;
}

/** Positions: `count` items of `width` numbers, a few NaN and -0. */
function makeXyz(rnd: () => number, count: number, width: number): Float32Array {
  const out = new Float32Array(count * width);
  for (let i = 0; i < out.length; i++) {
    const v = rnd();
    out[i] = v < 0.002 ? NaN : v < 0.004 ? -0 : (rnd() - 0.5) * 2000;
  }
  return out;
}

function makePick(rnd: () => number, objects: number, parts: number): PickState {
  const visible = new Uint8Array(objects);
  const chosen = new Uint8Array(objects);
  for (let o = 0; o < objects; o++) {
    visible[o] = rnd() < 0.85 ? 1 : 0;
    chosen[o] = rnd() < 0.25 ? 1 : 0;
  }
  const partFlags = new Uint8Array(parts);
  for (let p = 0; p < parts; p++) partFlags[p] = rnd() < 0.3 ? 1 : 0;
  return { visible, chosen, parts: partFlags };
}

function makeSets(rnd: () => number, width: number, groups: number, triangles: number, objects: number, parts: number, runs: number): RunSet[] {
  const sets: RunSet[] = [];
  for (let g = 0; g < groups; g++) {
    const tris = Math.max(1, Math.floor(rnd() * triangles));
    sets.push({ runs: makeRuns(rnd, tris, objects, parts, Math.floor(rnd() * runs)), xyz: makeXyz(rnd, tris, width) });
  }
  return sets;
}

/** A made-up matrix: the identity, or affine rows with the bottom row near (0,0,0,1) as a perspective view has it. */
function makeMatrix(rnd: () => number, identity: boolean): Float64Array {
  const m = new Float64Array(16);
  if (identity) {
    m.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    return m;
  }
  for (let i = 0; i < 16; i++) m[i] = (rnd() - 0.5) * 4;
  m[3] = (rnd() - 0.5) * 0.02;
  m[7] = (rnd() - 0.5) * 0.02;
  m[11] = (rnd() - 0.5) * 0.02;
  m[15] = 1 + (rnd() - 0.5) * 0.5;
  return m;
}

function makeWorldSets(rnd: () => number, groups: number, triangles: number, objects: number, parts: number, runs: number): WorldSet[] {
  return makeSets(rnd, 9, groups, triangles, objects, parts, runs).map((s) => {
    const identity = rnd() < 0.5;
    return { runs: s.runs, xyz: s.xyz, matrix: makeMatrix(rnd, identity), identity };
  });
}

// ---- made-up scenarios
const rnd = prng(20261219);
const SCENARIOS = 600;
for (let n = 0; n < SCENARIOS; n++) {
  const objects = 1 + Math.floor(rnd() * 40);
  const parts = Math.floor(rnd() * 6);
  const cap = rnd() < 0.1 ? Math.floor(rnd() * 20) : 1_000_000;
  const faces = makeSets(rnd, 9, 1 + Math.floor(rnd() * 6), 300, objects, parts, 25);
  const edges = makeSets(rnd, 6, Math.floor(rnd() * 4), 200, objects, parts, 15);
  const pick = makePick(rnd, objects, parts);

  const ts = gatherSelectionTs(faces, edges, pick, cap);
  const mod = wasm.strict(4001, selectionArgs(faces, edges, pick, cap)) as [Float32Array, Float32Array];
  check(sameNumbers(ts[0], mod[0]) && sameNumbers(ts[1], mod[1]), `gather scenario ${n}`);
  const routed = gatherSelection(faces, edges, pick, cap);
  check(sameNumbers(ts[0], routed[0]) && sameNumbers(ts[1], routed[1]), `routed gather scenario ${n}`);
  cases += 2;
  if (ts[0].length + ts[1].length > 0) nonEmpty += 2;

  // world ops: an object's triangles in the world (4002), and the first triangle matching corners (4003): exact,
  // perturbed by less than the tolerance, far off, and NaN
  const world = makeWorldSets(rnd, 1 + Math.floor(rnd() * 5), 300, objects, parts, 25);
  for (let q = 0; q < 3; q++) {
    const obj = Math.floor(rnd() * (objects + 2)) - 1;
    const tsCorners = objectCornersTs(world, obj);
    const modCorners = wasm.strict(4002, worldArgs(world, obj).args) as Float32Array;
    check(sameNumbers(tsCorners, modCorners), `objectCorners scenario ${n} object ${obj}`);
    check(sameNumbers(tsCorners, objectCorners(world, obj)), `routed objectCorners scenario ${n} object ${obj}`);
    cases += 2;
    if (tsCorners.length > 0) nonEmpty += 2;

    const tri = tsCorners.length >= 9 ? Math.floor(rnd() * (tsCorners.length / 9)) : -1;
    const kind = rnd();
    const corners = new Array<number>(9);
    for (let i = 0; i < 9; i++) {
      const base = tri >= 0 ? tsCorners[9 * tri + i]! : 0;
      corners[i] = kind < 0.5 ? base : kind < 0.8 ? base + (rnd() - 0.5) * 2e-4 : rnd() < 0.5 ? base + 0.5 : NaN;
    }
    const expected = cornersMatchTs(world, obj, corners);
    const wArgs = worldArgs(world, obj, corners);
    const f = wasm.strict(4003, wArgs.args) as number[];
    const got = f.length === 0 ? null : { set: wArgs.kept[f[0]!]!, t: f[1]!, world: Float32Array.from(f.slice(2)) };
    const agree =
      expected === null
        ? got === null
        : got !== null && got.set === expected.set && got.t === expected.t && sameNumbers(expected.world, got.world);
    check(agree, `cornersMatch scenario ${n} object ${obj} kind ${kind.toFixed(2)}`);
    const routed = cornersMatch(world, obj, corners);
    check(
      expected === null ? routed === null : routed !== null && routed.set === expected.set && routed.t === expected.t,
      `routed cornersMatch scenario ${n} object ${obj}`,
    );
    cases += 3;
    if (expected !== null) nonEmpty += 3;
  }
}
console.log(`made-up scenarios: ${SCENARIOS}, cases ${cases}, non-empty ${nonEmpty}`);
check(cases >= 1000, "at least 1,000 cases");

// ---- one million triangles: the selection, timed TypeScript against the module (best of three, warm)
{
  const r = prng(7);
  const groups = 1000;
  const faces: RunSet[] = [];
  for (let g = 0; g < groups; g++) {
    const runs = new Int32Array(4 * 20);
    for (let k = 0; k < 20; k++) runs.set([Math.floor(r() * 500), r() < 0.5 ? -1 : Math.floor(r() * 30), k * 50, k * 50 + 50], 4 * k);
    faces.push({ runs, xyz: makeXyz(r, 1000, 9) });
  }
  const objects = 500;
  const pick: PickState = {
    visible: new Uint8Array(objects).fill(1),
    chosen: Uint8Array.from({ length: objects }, () => (r() < 0.1 ? 1 : 0)),
    parts: new Uint8Array(30),
  };
  const cap = 1_000_000;
  const time = (fn: () => unknown): number => {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      fn();
      best = Math.min(best, performance.now() - t0);
    }
    return best;
  };
  const tsOut = gatherSelectionTs(faces, [], pick, cap)[0];
  const modOut = wasm.strict(4001, selectionArgs(faces, [], pick, cap)) as [Float32Array, Float32Array];
  check(sameNumbers(tsOut, modOut[0]), "1,000,000-triangle selection: same triangles");
  cases++;
  const tsMs = time(() => gatherSelectionTs(faces, [], pick, cap));
  const modMs = time(() => gatherSelection(faces, [], pick, cap));
  console.log(
    `selection of ${(groups * 1000).toLocaleString("en")} triangles (${(tsOut.length / 9).toLocaleString("en")} picked): ` +
      `TypeScript ${tsMs.toFixed(2)} ms, module ${modMs.toFixed(2)} ms (best of three, warm, with the call's copies)`,
  );

  // an object's triangles in the world over the same million (object 3 of 500, about a 500th of the faces, with its matrices)
  const worldSets: WorldSet[] = faces.map((f) => ({ runs: f.runs, xyz: f.xyz, matrix: makeMatrix(r, false), identity: false }));
  const objTs = objectCornersTs(worldSets, 3);
  const objMod = wasm.strict(4002, worldArgs(worldSets, 3).args) as Float32Array;
  check(sameNumbers(objTs, objMod), "1,000,000-triangle object: same world corners");
  cases++;
  const objTsMs = time(() => objectCornersTs(worldSets, 3));
  const objModMs = time(() => objectCorners(worldSets, 3));
  console.log(
    `object 3 of 1,000,000 triangles (${(objTs.length / 9).toLocaleString("en")} triangles, transformed): ` +
      `TypeScript ${objTsMs.toFixed(2)} ms, module ${objModMs.toFixed(2)} ms (best of three, warm, with the call's copies)`,
  );
}

console.log(failures === 0 ? `all ${cases} cases pass, ${failures} failures` : `${failures} FAILURES`);
if (failures > 0) process.exit(1);
