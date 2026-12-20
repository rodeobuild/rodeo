// Checks the kept groups of geom.wasm's meshPick (../rust/src/mesh_pick.rs, ops 4004 to 4010; the matrices and the object lists are checked in meshPickMatrixHeldWasm.check.ts): a face or edge group's
// runs and positions kept in the module under a key, and the selection, object-triangle and corner-match answers by key,
// against meshPick.ts's TypeScript bodies, on 1,200 seeded made-up scenes (empty groups, runs past a group's end, NaN and
// -0 positions, hidden and shown objects, out-of-range objects and parts, caps reached and not, world matrices that
// change between calls). Every keyed answer is also read back with wasm.strict, so a hand-off, a -1 or a trap fails it.
// Covers: first use held on the spot, a key dropped before the call, a rebuild that drops the old keys, a key never
// held, a module started afresh (wasm.use(null) then wasm.use(bytes)), 1,000 groups held and dropped (wasm.held() back to
// its base), 1,000 groups collected without a drop (the registry drops them; needs --expose-gc), and timings at 1,000,000
// triangles: TypeScript, the copying ops, and by key. Run from web/:
//   npx tsx --expose-gc packages/geom/src/meshPickHeldWasm.check.ts </dev/null

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  cornersMatchKeyed,
  cornersMatchTs,
  dropHeldSet,
  gatherSelection,
  gatherSelectionKeyed,
  gatherSelectionTs,
  newHeldSetKey,
  objectCorners,
  objectCornersKeyed,
  objectCornersTs,
  watchHeldSet,
  type CornersMatch,
  type KeyedWorldSet,
  type PickState,
} from "./meshPick.ts";

const GATHER_HELD = 4006;
const OBJECT_HELD = 4007;
const MATCH_HELD = 4008;
const OBJECT_SETS = 4010;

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

/** Two arrays with the same numbers, NaN and -0 to the bit (Object.is). */
function sameArray(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
  return true;
}

function sameMatch(a: CornersMatch | null, b: CornersMatch | null): boolean {
  if (a === null || b === null) return a === b;
  return a.set === b.set && a.t === b.t && sameArray(a.world, b.world);
}

/** Runs over `triangles` items: objects and parts past their ranges or -1, starts and lengths past the end. */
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

/** A made-up world matrix: the identity, or affine rows with the bottom row near (0,0,0,1) as a perspective view has it. */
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

/** A group the check keeps: its key, runs, positions and world matrix (which a scene may change between calls). */
interface Group {
  readonly key: number;
  readonly runs: Int32Array;
  readonly xyz: Float32Array;
  matrix: Float64Array;
  identity: boolean;
}

/** A group with its own key, watched by the group itself, as the view makes its groups. */
function newGroup(runs: Int32Array, xyz: Float32Array, matrix: Float64Array, identity: boolean): Group {
  const g: Group = { key: newHeldSetKey(), runs, xyz, matrix, identity };
  watchHeldSet(g, g.key);
  return g;
}

function makeGroups(rnd: () => number, width: number, count: number, triangles: number, objects: number, parts: number, runs: number): Group[] {
  const out: Group[] = [];
  for (let i = 0; i < count; i++) {
    const tris = Math.max(1, Math.floor(rnd() * triangles));
    const identity = rnd() < 0.5;
    out.push(newGroup(makeRuns(rnd, tris, objects, parts, Math.floor(rnd() * runs)), makeXyz(rnd, tris, width), makeMatrix(rnd, identity), identity));
  }
  return out;
}

/** A group as the keyed calls take it: its key, its runs and positions (loaded only when the module must keep them), its matrix now. */
function asWorld(g: Group): KeyedWorldSet {
  return { key: g.key, load: () => ({ runs: g.runs, xyz: g.xyz }), matrix: g.matrix, identity: g.identity };
}

/** The keys of the groups, as the keyed selection takes them. */
function keysOf(sets: readonly Group[]): Float64Array {
  return Float64Array.from(sets, (s) => s.key);
}

/** The groups with a run of object obj: the ones whose matrices objectCornersHeld needs (the others are never sent one). */
function withObject(sets: readonly Group[], obj: number): Group[] {
  return sets.filter((g) => {
    for (let r = 0; r < g.runs.length; r += 4) if (g.runs[r] === obj) return true;
    return false;
  });
}

/** The keys, the flat matrices and the identity flags of the groups, as the keyed world ops take them. */
function packOf(sets: readonly Group[]): [Float64Array, Float64Array, Uint8Array] {
  const keys = new Float64Array(sets.length);
  const mats = new Float64Array(16 * sets.length);
  const identity = new Uint8Array(sets.length);
  sets.forEach((s, k) => {
    keys[k] = s.key;
    mats.set(s.matrix.subarray(0, 16), 16 * k);
    identity[k] = s.identity ? 1 : 0;
  });
  return [keys, mats, identity];
}

/** True when the module answers the call by key (an object), not the -1 of a key it does not keep. */
function keptAnswer(op: number, args: unknown[]): boolean {
  return typeof wasm.strict(op, args) === "object";
}

/** The world ops of one object, by key and by TypeScript, with the corner-match and the module's answers checked. */
function checkWorld(label: string, faces: Group[], obj: number, rnd: () => number): void {
  const got = objectCornersKeyed(faces.map(asWorld), obj);
  const want = objectCornersTs(faces, obj);
  check(sameArray(got, want), `${label}: object ${obj} corners`);
  check(keptAnswer(OBJECT_HELD, [keysOf(withObject(faces, obj)), obj]), `${label}: object ${obj} corners kept`);

  let corners: number[];
  const pick = rnd();
  if (want.length >= 9 && pick < 0.5) {
    const t = Math.floor(rnd() * (want.length / 9));
    corners = Array.from(want.subarray(9 * t, 9 * t + 9));
    if (rnd() < 0.3) corners[Math.floor(rnd() * 9)]! += rnd() < 0.5 ? 1e-4 : 0.5;
  } else {
    corners = Array.from({ length: 9 }, () => (rnd() < 0.1 ? NaN : (rnd() - 0.5) * 2000));
  }
  const gotM = cornersMatchKeyed(faces.map(asWorld), obj, corners);
  const wantM = cornersMatchTs(faces, obj, corners);
  check(sameMatch(gotM, wantM), `${label}: object ${obj} corner match`);
  check(keptAnswer(MATCH_HELD, [...packOf(faces), obj, Float64Array.from(corners)]), `${label}: object ${obj} match kept`);
}

// ---- A: 1,200 seeded scenes: selection, object corners, corner match; a key dropped before the call; a matrix that changes ----
let scenes = 0;
let heldSelections = 0;
for (let seed = 1; seed <= 1200; seed++) {
  const rnd = prng(seed * 104729);
  const objects = 1 + Math.floor(rnd() * 12);
  const parts = Math.floor(rnd() * 4);
  const faces = makeGroups(rnd, 9, Math.floor(rnd() * 6), 300, objects, parts, 20);
  const edges = makeGroups(rnd, 6, Math.floor(rnd() * 4), 300, objects, parts, 20);
  const dropped = faces.length > 0 && rnd() < 0.2 ? faces[0]! : null;
  if (dropped) {
    dropHeldSet(dropped.key);
    check(!keptAnswer(GATHER_HELD, [keysOf(faces), keysOf(edges), new Uint8Array(objects), new Uint8Array(objects), new Uint8Array(parts), 1e9]), `scene ${seed}: a dropped key is not kept`);
  }

  const pick = makePick(rnd, objects, parts);
  const cap = rnd() < 0.2 ? Math.floor(rnd() * 200) : 1e9;
  const got = gatherSelectionKeyed(faces.map(asWorld), edges.map(asWorld), pick, cap);
  const want = gatherSelectionTs(faces, edges, pick, cap);
  check(sameArray(got[0], want[0]) && sameArray(got[1], want[1]), `scene ${seed}: selection (cap ${cap})`);
  const kept = keptAnswer(GATHER_HELD, [keysOf(faces), keysOf(edges), pick.visible, pick.chosen, pick.parts, cap]);
  check(kept, `scene ${seed}: selection kept`);
  if (kept && want[0].length + want[1].length > 0) heldSelections++;

  const obj = Math.floor(rnd() * (objects + 2)) - 1;
  checkWorld(`scene ${seed}`, faces, obj, rnd);
  if (faces.length > 0 && rnd() < 0.3) {
    // a matrix that changes between calls: the answers follow it, never the matrix the group had when it was kept
    const g = faces[Math.floor(rnd() * faces.length)]!;
    g.identity = rnd() < 0.5;
    g.matrix = makeMatrix(rnd, g.identity);
    checkWorld(`scene ${seed} after a matrix change`, faces, obj, rnd);
  }
  for (const g of [...faces, ...edges]) dropHeldSet(g.key);
  scenes++;
}
check(scenes === 1200, `1,200 scenes run (${scenes})`);

// ---- B: a rebuild drops the old keys; the new groups get new keys and answer the TypeScript's way; a drop re-holds ----
{
  const rnd = prng(7);
  const oldFaces = makeGroups(rnd, 9, 4, 200, 6, 2, 12);
  const pick = makePick(rnd, 6, 2);
  gatherSelectionKeyed(oldFaces.map(asWorld), [], pick, 1e9);
  check(keptAnswer(GATHER_HELD, [keysOf(oldFaces), new Float64Array(0), pick.visible, pick.chosen, pick.parts, 1e9]), "rebuild: old groups kept before the rebuild");
  for (const g of oldFaces) dropHeldSet(g.key);
  check(wasm.strict(GATHER_HELD, [keysOf(oldFaces), new Float64Array(0), pick.visible, pick.chosen, pick.parts, 1e9]) === -1, "rebuild: the old keys are gone");

  const newFaces = makeGroups(rnd, 9, 4, 200, 6, 2, 12);
  const got = gatherSelectionKeyed(newFaces.map(asWorld), [], pick, 1e9);
  check(sameArray(got[0], gatherSelectionTs(newFaces, [], pick, 1e9)[0]), "rebuild: new groups answer as the TypeScript does");
  const gotO = objectCornersKeyed(newFaces.map(asWorld), 3);
  check(sameArray(gotO, objectCornersTs(newFaces, 3)), "rebuild: new groups' object corners");

  // a drop after the answer: the next keyed call holds the group again and gives the same answer
  dropHeldSet(newFaces[1]!.key);
  check(wasm.strict(OBJECT_HELD, [keysOf(newFaces), 3]) === -1, "drop: a dropped group is not kept (-1)");
  check(sameArray(objectCornersKeyed(newFaces.map(asWorld), 3), objectCornersTs(newFaces, 3)), "drop: the next call holds it again and answers the same");
  check(keptAnswer(OBJECT_HELD, [keysOf(withObject(newFaces, 3)), 3]), "drop: the group is kept again");
  for (const g of newFaces) dropHeldSet(g.key);
}

// ---- C: a module started afresh (wasm.use(null) then the bytes): the kept groups are gone, the keyed calls hold them again ----
{
  const rnd = prng(11);
  const faces = makeGroups(rnd, 9, 5, 200, 8, 3, 15);
  const edges = makeGroups(rnd, 6, 2, 200, 8, 3, 15);
  const pick = makePick(rnd, 8, 3);
  gatherSelectionKeyed(faces.map(asWorld), edges.map(asWorld), pick, 1e9);
  await wasm.use(null);
  await wasm.use(bytes);
  check(wasm.held() === 0, "a module started afresh keeps nothing");
  check(wasm.strict(GATHER_HELD, [keysOf(faces), keysOf(edges), pick.visible, pick.chosen, pick.parts, 1e9]) === -1, "a module started afresh does not know the old keys");
  const got = gatherSelectionKeyed(faces.map(asWorld), edges.map(asWorld), pick, 1e9);
  check(sameArray(got[0], gatherSelectionTs(faces, edges, pick, 1e9)[0]) && sameArray(got[1], gatherSelectionTs(faces, edges, pick, 1e9)[1]), "a module started afresh: the selection by key is the TypeScript's");
  check(keptAnswer(GATHER_HELD, [keysOf(faces), keysOf(edges), pick.visible, pick.chosen, pick.parts, 1e9]), "a module started afresh: the groups are kept again");
  for (const g of [...faces, ...edges]) dropHeldSet(g.key);
}

// ---- D: a key never held answers -1, and the keyed call holds it on the spot ----
{
  const rnd = prng(19);
  const never = newHeldSetKey();
  check(wasm.strict(OBJECT_HELD, [Float64Array.of(never), 0]) === -1, "a key never held answers -1");
  const g = makeGroups(rnd, 9, 1, 100, 4, 1, 6)[0]!;
  check(sameArray(objectCornersKeyed([asWorld(g)], 1), objectCornersTs([g], 1)), "a group whose key was never held answers as the TypeScript does");
  check(keptAnswer(OBJECT_SETS, [keysOf([g]), 1]), "a group whose key was never held is kept by the call");
  dropHeldSet(g.key);
}

// ---- E: 1,000 groups held and dropped: wasm.held() counts each once, and is back to its base ----
{
  const base = wasm.held();
  const rnd = prng(23);
  const pick = makePick(rnd, 4, 1);
  const groups: Group[] = [];
  for (let i = 0; i < 1000; i++) {
    const g = makeGroups(rnd, 9, 1, 30, 4, 1, 3)[0]!;
    groups.push(g);
    gatherSelectionKeyed([asWorld(g)], [], pick, 1e9);
  }
  check(wasm.held() === base + 1000, `1,000 groups held count as 1,000 (held ${wasm.held() - base})`);
  for (const g of groups) gatherSelectionKeyed([asWorld(g)], [], pick, 1e9);
  check(wasm.held() === base + 1000, "asking again holds nothing more");
  for (const g of groups) dropHeldSet(g.key);
  check(wasm.held() === base, `1,000 groups dropped: held back to the base (${wasm.held()} vs ${base})`);
}

// ---- F: groups collected without a drop are dropped by the registry (needs --expose-gc) ----
{
  const gc = (globalThis as { gc?: () => void }).gc;
  if (!gc) {
    check(false, "run with --expose-gc to test the registry's drop");
  } else {
    const base = wasm.held();
    const rnd = prng(29);
    const pick = makePick(rnd, 4, 1);
    const askOne = (): void => {
      const g = makeGroups(rnd, 9, 1, 30, 4, 1, 3)[0]!;
      gatherSelectionKeyed([asWorld(g)], [], pick, 1e9);
    };
    for (let i = 0; i < 1000; i++) askOne();
    check(wasm.held() === base + 1000, "1,000 groups held before collection");
    for (let i = 0; i < 40 && wasm.held() > base; i++) {
      gc();
      await new Promise((r) => setTimeout(r, 5));
    }
    check(wasm.held() === base, `1,000 groups collected without a drop: held back to the base (${wasm.held()} vs ${base})`);
  }
}

// ---- G: timings at 1,000,000 triangles (1,000 groups of 1,000): TypeScript, the copying op, by key ----
{
  const rnd = prng(31);
  const objects = 2000;
  const parts = 40;
  const groups: Group[] = [];
  for (let i = 0; i < 1000; i++) {
    const tris = 1000;
    const runs = new Int32Array(3 * 4);
    for (let r = 0; r < 3; r++) runs.set([Math.floor(rnd() * objects), rnd() < 0.5 ? -1 : Math.floor(rnd() * parts), r * 333, r * 333 + 333], 4 * r);
    groups.push(newGroup(runs, makeXyz(rnd, tris, 9), makeMatrix(rnd, false), false));
  }
  const pick: PickState = {
    visible: new Uint8Array(objects).fill(1),
    chosen: Uint8Array.from({ length: objects }, () => (rnd() < 0.052 ? 1 : 0)),
    parts: Uint8Array.from({ length: parts }, () => (rnd() < 0.02 ? 1 : 0)),
  };
  const best = (fn: () => unknown): number => {
    fn();
    let b = Infinity;
    for (let i = 0; i < 3; i++) {
      const t = performance.now();
      fn();
      b = Math.min(b, performance.now() - t);
    }
    return b;
  };
  // the keyed sets are built once, as the view keeps its groups' keys (not inside the timed calls)
  const kept = groups.map(asWorld);
  const sel = (): unknown => gatherSelectionTs(groups, [], pick, 1e9);
  const copy = (): unknown => gatherSelection(groups, [], pick, 1e9);
  const keyed = (): unknown => gatherSelectionKeyed(kept, [], pick, 1e9);
  const want = gatherSelectionTs(groups, [], pick, 1e9)[0];
  check(sameArray(gatherSelection(groups, [], pick, 1e9)[0], want) && sameArray(gatherSelectionKeyed(kept, [], pick, 1e9)[0], want), "timing scene: selection agrees");
  const picked = want.length / 9;
  const tsSel = best(sel);
  const copySel = best(copy);
  const keySel = best(keyed);

  const obj = groups[0]!.runs[0]!;
  const wantC = objectCornersTs(groups, obj);
  check(sameArray(objectCorners(groups, obj), wantC) && sameArray(objectCornersKeyed(kept, obj), wantC), "timing scene: object corners agree");
  const tsObj = best(() => objectCornersTs(groups, obj));
  const copyObj = best(() => objectCorners(groups, obj));
  const keyObj = best(() => objectCornersKeyed(kept, obj));

  console.log(`selection of 1,000,000 triangles (${picked.toLocaleString("en")} picked): TypeScript ${tsSel.toFixed(2)} ms, copying ${copySel.toFixed(2)} ms, by key ${keySel.toFixed(2)} ms (best of three, warm)`);
  console.log(`object ${obj} of 1,000,000 triangles (${(wantC.length / 9).toLocaleString("en")} triangles, transformed): TypeScript ${tsObj.toFixed(2)} ms, copying ${copyObj.toFixed(2)} ms, by key ${keyObj.toFixed(2)} ms (best of three, warm)`);
  for (const g of groups) dropHeldSet(g.key);
}

console.log(failures === 0 ? `all ${cases} cases pass, 0 failures` : `${failures} of ${cases} cases FAILED`);
if (failures > 0) process.exitCode = 1;
