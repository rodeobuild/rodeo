// Checks the world matrices that meshPick keeps in geom.wasm (ops 4009 and 4010; ../rust/src/mesh_pick.rs) and the object
// triangles by key that they serve (objectCornersKeyed, op 4007), against objectCornersTs, on 1,000 seeded made-up scenes:
// matrices and identity flags that change between calls, sets that hold the object and sets that do not, drops, a key
// held directly (which resets its matrix), a never-held key, a module started afresh (wasm.use(null) then the bytes), an
// empty list; then 1,000 groups held and dropped (wasm.held() back to its base) and 1,000 collected without a drop (the
// registry drops them; needs --expose-gc). Run from web/:
//   node --expose-gc --import tsx packages/geom/src/meshPickMatrixHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import { dropHeldSet, newHeldSetKey, objectCornersKeyed, objectCornersTs, watchHeldSet, type KeyedWorldSet } from "./meshPick.ts";

const HOLD_OP = 4004;
const OBJECT_HELD_OP = 4007;
const SETS_OP = 4010;

let failures = 0;
let cases = 0;
function check(ok: boolean, what: string): void {
  cases++;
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

function sameArray(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

/** A made-up world set: runs over a few objects (some past the triangles, some empty), positions, a matrix, an identity flag. */
interface Set_ {
  key: number;
  runs: Int32Array;
  xyz: Float32Array;
  matrix: Float64Array;
  identity: boolean;
}

function newSet(rnd: () => number, objects: number): Set_ {
  const n = 1 + Math.floor(rnd() * 4);
  const runs = new Int32Array(4 * n);
  for (let r = 0; r < n; r++) {
    const start = Math.floor(rnd() * 5);
    const end = start + Math.floor(rnd() * 6);
    runs.set([Math.floor(rnd() * objects), rnd() < 0.4 ? -1 : Math.floor(rnd() * 3), start, end], 4 * r);
  }
  const xyz = new Float32Array(12 * 9).map(() => rnd() * 20 - 10);
  const matrix = new Float64Array(16).map(() => rnd() * 4 - 2);
  matrix[15] = 1;
  return { key: newHeldSetKey(), runs, xyz, matrix, identity: rnd() < 0.15 };
}

/** Changes a set's matrix (one entry) or its identity flag, as a view does when an object moves. */
function change(rnd: () => number, s: Set_): void {
  if (rnd() < 0.3) s.identity = !s.identity;
  else s.matrix[Math.floor(rnd() * 16)] = rnd() * 4 - 2;
}

function asKeyed(s: Set_): KeyedWorldSet {
  return { key: s.key, load: () => ({ runs: s.runs, xyz: s.xyz }), matrix: s.matrix, identity: s.identity };
}

function keysOf(sets: readonly Set_[]): Float64Array {
  return Float64Array.from(sets, (s) => s.key);
}

/** The positions of the sets holding a run of obj: what the module lists for 4010. */
function holdingOf(sets: readonly Set_[], obj: number): number[] {
  const out: number[] = [];
  sets.forEach((s, i) => {
    for (let r = 0; r < s.runs.length; r += 4) if (s.runs[r] === obj) return void out.push(i);
  });
  return out;
}

// ---- A: 1,000 seeded scenes; matrices change between calls, sets come and go, never-held keys appear ----
{
  const objects = 6;
  for (let scene = 0; scene < 1000; scene++) {
    const rnd = prng(1000 + scene);
    let sets: Set_[] = Array.from({ length: 1 + Math.floor(rnd() * 6) }, () => newSet(rnd, objects));
    for (let round = 0; round < 3; round++) {
      for (const s of sets) if (rnd() < 0.4) change(rnd, s);
      if (round === 1 && rnd() < 0.3) {
        const gone = sets[0]!;
        dropHeldSet(gone.key);
        sets = [...sets.slice(1), newSet(rnd, objects)];
      }
      if (round === 2 && rnd() < 0.3) sets.push({ ...newSet(rnd, objects), key: newHeldSetKey() });
      const obj = Math.floor(rnd() * (objects + 1));
      const got = objectCornersKeyed(sets.map(asKeyed), obj);
      const want = objectCornersTs(sets, obj);
      check(sameArray(got, want), `scene ${scene} round ${round}: object ${obj} corners match the TypeScript`);
      const listed = wasm.strict(SETS_OP, [keysOf(sets), obj]);
      check(Array.isArray(listed) && sameArray(listed as number[], holdingOf(sets, obj)), `scene ${scene} round ${round}: 4010 lists the sets holding object ${obj}`);
    }
    for (const s of sets) dropHeldSet(s.key);
  }
}

// ---- B: a key held directly (4004) resets its kept matrix: the next call sends it again and answers as the TypeScript ----
{
  const rnd = prng(41);
  for (let i = 0; i < 100; i++) {
    const sets = [newSet(rnd, 3), newSet(rnd, 3)];
    const obj = Math.floor(rnd() * 3);
    check(sameArray(objectCornersKeyed(sets.map(asKeyed), obj), objectCornersTs(sets, obj)), `B ${i}: first call matches`);
    const s = sets[0]!;
    wasm.strict(HOLD_OP, [s.key, s.runs, s.xyz]);
    if (holdingOf([s], obj).length > 0) check(wasm.strict(OBJECT_HELD_OP, [Float64Array.of(s.key), obj]) === -1, `B ${i}: a held set with no matrix kept answers -1`);
    change(rnd, sets[1]!);
    check(sameArray(objectCornersKeyed(sets.map(asKeyed), obj), objectCornersTs(sets, obj)), `B ${i}: after a direct hold, the call answers as the TypeScript`);
    for (const x of sets) dropHeldSet(x.key);
  }
}

// ---- C: a never-held key answers -1 by the list op, and the keyed call holds it on the spot ----
{
  const rnd = prng(53);
  const never = newHeldSetKey();
  check(wasm.strict(SETS_OP, [Float64Array.of(never), 0]) === -1, "C: a key never held answers -1 by 4010");
  check(wasm.strict(OBJECT_HELD_OP, [Float64Array.of(never), 0]) === -1, "C: a key never held answers -1 by 4007");
  const s = newSet(rnd, 2);
  s.runs.set([0, -1, 0, 3], 0);
  check(sameArray(objectCornersKeyed([asKeyed(s)], 0), objectCornersTs([s], 0)), "C: a set never held answers as the TypeScript does");
  check(Array.isArray(wasm.strict(SETS_OP, [Float64Array.of(s.key), 0])), "C: the call held it (4010 lists it now)");
  dropHeldSet(s.key);
  check(objectCornersKeyed([], 0).length === 0, "C: no sets, no triangles");
}

// ---- D: a module started afresh keeps nothing; the calls hold and send again, and answer as the TypeScript ----
{
  const rnd = prng(61);
  const sets = [newSet(rnd, 3), newSet(rnd, 3), newSet(rnd, 3)];
  check(sameArray(objectCornersKeyed(sets.map(asKeyed), 1), objectCornersTs(sets, 1)), "D: before the restart");
  await wasm.use(null);
  await wasm.use(bytes);
  check(wasm.held() === 0, "D: a module started afresh keeps nothing");
  change(rnd, sets[0]!);
  check(sameArray(objectCornersKeyed(sets.map(asKeyed), 1), objectCornersTs(sets, 1)), "D: after the restart, a changed matrix answers as the TypeScript");
  for (const s of sets) dropHeldSet(s.key);
}

// ---- E: 1,000 groups held and dropped: wasm.held() counts each once, and is back to its base ----
{
  const base = wasm.held();
  const rnd = prng(71);
  const sets: Set_[] = [];
  for (let i = 0; i < 1000; i++) {
    const s = newSet(rnd, 4);
    sets.push(s);
    objectCornersKeyed([asKeyed(s)], i % 4);
  }
  check(wasm.held() === base + 1000, `E: 1,000 groups held count as 1,000 (held ${wasm.held() - base})`);
  for (const s of sets) dropHeldSet(s.key);
  check(wasm.held() === base, `E: 1,000 groups dropped: held back to the base (${wasm.held()} vs ${base})`);
}

// ---- F: groups collected without a drop are dropped by the registry (needs --expose-gc) ----
{
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) {
    check(false, "F: run with --expose-gc to test the registry's drop");
  } else {
    const base = wasm.held();
    const rnd = prng(79);
    const askOne = (): void => {
      const s = newSet(rnd, 4);
      watchHeldSet(s, s.key);
      objectCornersKeyed([asKeyed(s)], 1);
    };
    for (let i = 0; i < 1000; i++) askOne();
    check(wasm.held() === base + 1000, "F: 1,000 groups held before collection");
    for (let i = 0; i < 40 && wasm.held() > base; i++) {
      gc();
      await new Promise((r) => setTimeout(r, 5));
    }
    check(wasm.held() === base, `F: 1,000 groups collected without a drop: held back to the base (${wasm.held()} vs ${base})`);
  }
}

console.log(failures === 0 ? `all ${cases} cases pass, 0 failures` : `${failures} of ${cases} cases FAILED`);
if (failures > 0) process.exitCode = 1;
