// Checks the pieces a big kept group is sent in (meshPick.ts holdSet: holdStart 4011 and holdPart 4012 for a group over
// HOLD_WHOLE numbers, rust/src/mesh_pick.rs hold_start and hold_part), against meshPick.ts's TypeScript bodies: a
// 300,000-triangle group (over the whole-call size, so it is sent in pieces), a group whose lists are exact multiples of a
// piece, a group with no runs, and a small group sent whole, all gathered by key and compared with gatherSelectionTs to
// the bit; the module's held count goes up once per group and back when they are dropped.
// PLANT=1 runs the same with the second piece of the first group raised by one (a planted fault): the check must FAIL, which shows it sees
// a wrong piece. Run from web/:
//   npx tsx --expose-gc packages/geom/src/meshPickPiecesWasm.check.ts </dev/null
//   PLANT=1 npx tsx --expose-gc packages/geom/src/meshPickPiecesWasm.check.ts </dev/null   (must FAIL)

import { readFileSync } from "node:fs";
import { wasm } from "./wasm.ts";
import {
  dropHeldSet,
  gatherSelectionKeyed,
  gatherSelectionTs,
  newHeldSetKey,
  watchHeldSet,
  type KeyedRunSet,
  type PickState,
} from "./meshPick.ts";

const HOLD_START = 4011;
const HOLD_PART = 4012;
const PIECE = 1 << 18;
const PLANT = process.env.PLANT === "1";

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

interface Group {
  readonly key: number;
  readonly runs: Int32Array;
  readonly xyz: Float32Array;
}

/** A group the check keeps under its own key, watched by itself as the view's groups are. */
function newGroup(runs: Int32Array, xyz: Float32Array): Group {
  const g: Group = { key: newHeldSetKey(), runs, xyz };
  watchHeldSet(g, g.key);
  return g;
}

/** Runs over `triangles` triangles and `objects` objects (4 numbers a run). */
function makeRuns(rnd: () => number, triangles: number, objects: number, count: number): Int32Array {
  const out = new Int32Array(count * 4);
  for (let r = 0; r < count; r++) {
    const start = Math.floor(rnd() * triangles);
    const length = Math.min(triangles - start, Math.floor(rnd() * 3000));
    out.set([Math.floor(rnd() * objects), rnd() < 0.5 ? -1 : Math.floor(rnd() * 3), start, start + length], 4 * r);
  }
  return out;
}

function makeXyz(rnd: () => number, triangles: number): Float32Array {
  const out = new Float32Array(triangles * 9);
  for (let i = 0; i < out.length; i++) out[i] = (rnd() - 0.5) * 2000;
  return out;
}

/** Sends a group the way holdSet does, but with one number of the positions shifted when PLANT is set. */
function plantedHold(g: Group): void {
  wasm.strict(HOLD_START, [g.key, g.runs.length, g.xyz.length]);
  for (let i = 0; i < g.runs.length; i += PIECE) wasm.strict(HOLD_PART, [g.key, 0, g.runs.subarray(i, i + PIECE)]);
  for (let i = 0; i < g.xyz.length; i += PIECE) {
    const piece = g.xyz.slice(i, i + PIECE);
    if (i === PIECE) for (let k = 0; k < piece.length; k++) piece[k] = piece[k]! + 1; // the planted fault: the second piece is all wrong
    wasm.strict(HOLD_PART, [g.key, 1, piece]);
  }
}

const rnd = prng(20261222);
const pickFor = (objects: number, parts: number): PickState => ({
  visible: Uint8Array.from({ length: objects }, () => (rnd() < 0.9 ? 1 : 0)),
  chosen: Uint8Array.from({ length: objects }, () => (rnd() < 0.3 ? 1 : 0)),
  parts: Uint8Array.from({ length: parts }, () => (rnd() < 0.4 ? 1 : 0)),
});

const base = wasm.held();
const groups: Group[] = [
  newGroup(makeRuns(rnd, 300_000, 40, 400), makeXyz(rnd, 300_000)),
  newGroup(makeRuns(rnd, PIECE, 40, 30), makeXyz(rnd, PIECE)),
  newGroup(new Int32Array(0), makeXyz(rnd, 150_000)),
  newGroup(makeRuns(rnd, 1000, 40, 20), makeXyz(rnd, 1000)),
];
const pick = pickFor(40, 3);

if (PLANT) {
  // the first group is sent with a shifted piece: the answer must differ from the TypeScript's
  plantedHold(groups[0]!);
  for (const g of groups.slice(1)) wasm.strict(4004, [g.key, g.runs, g.xyz]);
}

const sets: KeyedRunSet[] = groups.map((g) => ({ key: g.key, load: () => ({ runs: g.runs, xyz: g.xyz }) }));
const want = gatherSelectionTs(groups.map((g) => ({ runs: g.runs, xyz: g.xyz })), [], pick, 1e12)[0];
const got = gatherSelectionKeyed(sets, [], pick, 1e12)[0];
check(sameArray(got, want), `pieces: 300,000-triangle group and the rest gather the same (${want.length / 9} triangles)`);
check(wasm.held() === base + groups.length, `held counts each group once (${wasm.held() - base} of ${groups.length})`);

// the same groups again, asked by key: nothing is sent again and the answer is the same
check(sameArray(gatherSelectionKeyed(sets, [], pick, 1e12)[0], want), "asked again by key: the same answer");

for (const g of groups) dropHeldSet(g.key);
check(wasm.held() === base, `dropped: held back to the base (${wasm.held() - base} over)`);

console.log(failures === 0 ? `all ${cases} cases pass, 0 failures` : `${failures} of ${cases} cases FAILED`);
if (failures > 0) process.exitCode = 1;
