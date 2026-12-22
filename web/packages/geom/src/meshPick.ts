// The 3D view's picking loops in pure form (view3d.ts): the selection's triangles and edge segments gathered from
// the merged runs (gatherSelection), an object's triangles in the world (objectCorners), and the first triangle
// whose world corners match a pick (cornersMatch). Plain typed arrays in and out, with no THREE, DOM or editor
// imports. A matrix is THREE's Matrix4.elements (column-major), and the world corners are Vector3.applyMatrix4's
// arithmetic step for step, so the values are the same to the bit. The routed exports come with the Rust port
// (geom.wasm module 40, ../rust/src/mesh_pick.rs); the *Ts bodies are the fallback and the same values.
// The keyed exports (gatherSelectionKeyed, objectCornersKeyed, cornersMatchKeyed, ops 4004 to 4009) keep each group's runs
// and positions in the module under a key, so a call sends only the pick (or object and corners) and each set's current
// matrix; a key the module does not keep is held again on the spot, and a call that cannot reach the module falls back to
// the copying op and then to TypeScript, with the same answers.

import { NO_WASM } from "@rodeo.build/format";
import { RestingKeys } from "./heldRest.ts";
import { wasm } from "./wasm.ts";

/** The picking state the view keeps: per object whether it is visible (1) and chosen (1), per top-level part whether it is chosen (1). */
export interface PickState {
  readonly visible: Uint8Array;
  readonly chosen: Uint8Array;
  readonly parts: Uint8Array;
}

/** A group's runs (4 numbers a run: object, part (-1 for none), start, end) and its items (width numbers each: 9 a triangle, 6 a segment). */
export interface RunSet {
  readonly runs: Int32Array;
  readonly xyz: Float32Array;
}

/** A face group with its world matrix: `matrix` is Matrix4.elements, `identity` whether that matrix is the identity (no transform). */
export interface WorldSet extends RunSet {
  readonly matrix: Float64Array;
  readonly identity: boolean;
}

/** The first triangle a pick matched: its set, its triangle index in that set, and its world corners (9 numbers, as Float32). */
export interface CornersMatch {
  readonly set: number;
  readonly t: number;
  readonly world: Float32Array;
}

const NOTHING = new Float32Array(0);

/** Whether run r of runs is picked: its object visible, and the object chosen or its part chosen. */
function pickedAt(pick: PickState, runs: Int32Array, r: number): boolean {
  const obj = runs[r]!;
  if (pick.visible[obj] !== 1) return false;
  const part = runs[r + 1]!;
  return pick.chosen[obj] === 1 || (part >= 0 && pick.parts[part] === 1);
}

/** The picked items of one kind (width numbers each) from every set, in set and run order; none past cap. */
function gatherOne(sets: readonly RunSet[], width: number, pick: PickState, cap: number): Float32Array {
  let count = 0;
  for (const s of sets) for (let r = 0; r < s.runs.length; r += 4) if (pickedAt(pick, s.runs, r)) count += s.runs[r + 3]! - s.runs[r + 2]!;
  if (count === 0 || count > cap) return NOTHING;
  const out = new Float32Array(count * width);
  let at = 0;
  for (const s of sets) {
    for (let r = 0; r < s.runs.length; r += 4) {
      if (!pickedAt(pick, s.runs, r)) continue;
      const start = s.runs[r + 2]!;
      const end = s.runs[r + 3]!;
      out.set(s.xyz.subarray(start * width, end * width), at);
      at += (end - start) * width;
    }
  }
  return out;
}

/** The selected faces (9 numbers a triangle) and edge segments (6 a segment) of the picked runs, in the TypeScript's order. */
export function gatherSelectionTs(faces: readonly RunSet[], edges: readonly RunSet[], pick: PickState, cap: number): [Float32Array, Float32Array] {
  return [gatherOne(faces, 9, pick, cap), gatherOne(edges, 6, pick, cap)];
}

/** Whether a set holds a picked run. */
function hasPicked(set: RunSet, pick: PickState): boolean {
  for (let r = 0; r < set.runs.length; r += 4) if (pickedAt(pick, set.runs, r)) return true;
  return false;
}

/**
 * The arguments of gatherSelection (4001): the face and edge sets that hold a picked run (a set with none contributes
 * nothing, so it is not sent), then the pick state and the cap.
 */
export function selectionArgs(faces: readonly RunSet[], edges: readonly RunSet[], pick: PickState, cap: number): unknown[] {
  const f = faces.filter((s) => hasPicked(s, pick));
  const e = edges.filter((s) => hasPicked(s, pick));
  return [f.map((s) => s.runs), f.map((s) => s.xyz), e.map((s) => s.runs), e.map((s) => s.xyz), pick.visible, pick.chosen, pick.parts, cap];
}

/** The picked faces and edge segments, as the view's selection shows them: routed to geom.wasm (4001), else the TypeScript. */
export function gatherSelection(faces: readonly RunSet[], edges: readonly RunSet[], pick: PickState, cap: number): [Float32Array, Float32Array] {
  const out = wasm.call(4001, selectionArgs(faces, edges, pick, cap));
  if (out === NO_WASM) return gatherSelectionTs(faces, edges, pick, cap);
  return out as [Float32Array, Float32Array];
}

/** Whether a run list holds a run of object obj (any part). */
function hasObject(runs: Int32Array, obj: number): boolean {
  for (let r = 0; r < runs.length; r += 4) if (runs[r] === obj) return true;
  return false;
}

/**
 * The arguments of the world ops (4002, 4003): the sets that hold a run of the object (the rest contribute nothing), their
 * runs, positions, matrices and identity flags, the object, and the corners when there are some. kept maps each set sent to
 * its index in sets.
 */
export function worldArgs(sets: readonly WorldSet[], obj: number, corners?: ArrayLike<number>): { kept: number[]; args: unknown[] } {
  const kept: number[] = [];
  sets.forEach((s, k) => {
    if (hasObject(s.runs, obj)) kept.push(k);
  });
  const k = kept.map((i) => sets[i]!);
  const args: unknown[] = [k.map((s) => s.runs), k.map((s) => s.xyz), k.map((s) => s.matrix), Uint8Array.from(k, (s) => (s.identity ? 1 : 0)), obj];
  if (corners) {
    const c = new Float64Array(9).fill(NaN);
    for (let i = 0; i < 9 && i < corners.length; i++) c[i] = corners[i]!;
    args.push(c);
  }
  return { kept, args };
}

/** Every triangle of object obj's runs as world corners (9 numbers a triangle): routed to geom.wasm (4002), else the TypeScript. */
export function objectCorners(sets: readonly WorldSet[], obj: number): Float32Array {
  const { kept, args } = worldArgs(sets, obj);
  if (kept.length === 0) return new Float32Array(0);
  const out = wasm.call(4002, args);
  if (out === NO_WASM) return objectCornersTs(sets, obj);
  return out as Float32Array;
}

/** The first triangle of object obj whose world corners match corners (cornersMatchTs), its set an index into sets: routed (4003). */
export function cornersMatch(sets: readonly WorldSet[], obj: number, corners: ArrayLike<number>): CornersMatch | null {
  const { kept, args } = worldArgs(sets, obj, corners);
  if (kept.length === 0) return null;
  const out = wasm.call(4003, args);
  if (out === NO_WASM) return cornersMatchTs(sets, obj, corners);
  const f = out as number[];
  if (f.length === 0) return null;
  return { set: kept[f[0]!]!, t: f[1]!, world: Float32Array.from(f.slice(2)) };
}

/** Writes triangle t's three world corners (9 numbers) into out at at, as the view's worldCorners did; returns the index after them. */
export function writeCorners(set: WorldSet, t: number, out: { [i: number]: number }, at: number): number {
  const xyz = set.xyz;
  const e = set.matrix;
  for (let k = 0; k < 3; k++) {
    const i = 3 * (3 * t + k);
    const x = xyz[i]!;
    const y = xyz[i + 1]!;
    const z = xyz[i + 2]!;
    if (set.identity) {
      out[at++] = x;
      out[at++] = y;
      out[at++] = z;
      continue;
    }
    // THREE's Vector3.applyMatrix4: one divisor, then the three rows over the original components
    const w = 1 / (e[3]! * x + e[7]! * y + e[11]! * z + e[15]!);
    out[at++] = (e[0]! * x + e[4]! * y + e[8]! * z + e[12]!) * w;
    out[at++] = (e[1]! * x + e[5]! * y + e[9]! * z + e[13]!) * w;
    out[at++] = (e[2]! * x + e[6]! * y + e[10]! * z + e[14]!) * w;
  }
  return at;
}

/** Every triangle of object obj's runs in the sets, as world corners (9 numbers a triangle), in set and run order. */
export function objectCornersTs(sets: readonly WorldSet[], obj: number): Float32Array {
  let count = 0;
  for (const s of sets) for (let r = 0; r < s.runs.length; r += 4) if (s.runs[r] === obj) count += s.runs[r + 3]! - s.runs[r + 2]!;
  const out = new Float32Array(count * 9);
  let at = 0;
  for (const s of sets) {
    for (let r = 0; r < s.runs.length; r += 4) {
      if (s.runs[r] !== obj) continue;
      for (let t = s.runs[r + 2]!; t < s.runs[r + 3]!; t++) at = writeCorners(s, t, out, at);
    }
  }
  return out;
}

/**
 * The first triangle of object obj whose world corners are within 1e-3 of corners (9 numbers; NaN never matches), in
 * set and run order; null when none is. Each set's triangles are compared as they are made, so nothing past the hit is built.
 */
export function cornersMatchTs(sets: readonly WorldSet[], obj: number, corners: ArrayLike<number>): CornersMatch | null {
  const world = new Float32Array(9);
  for (let s = 0; s < sets.length; s++) {
    const set = sets[s]!;
    for (let r = 0; r < set.runs.length; r += 4) {
      if (set.runs[r] !== obj) continue;
      for (let t = set.runs[r + 2]!; t < set.runs[r + 3]!; t++) {
        writeCorners(set, t, world, 0);
        let same = true;
        for (let i = 0; i < 9 && same; i++) same = Math.abs(world[i]! - corners[i]!) <= 1e-3;
        if (same) return { set: s, t, world: Float32Array.from(world) };
      }
    }
  }
  return null;
}

// ---- kept groups (module 40, ops 4004 to 4008) ------------------------------------------------------------------------

const HOLD_OP = 4004;
const DROP_OP = 4005;
const HOLD_START_OP = 4011;
const HOLD_PART_OP = 4012;
const GATHER_HELD_OP = 4006;
const OBJECT_HELD_OP = 4007;
const MATCH_HELD_OP = 4008;
const MATRIX_HELD_OP = 4009;
const OBJECT_SETS_OP = 4010;

let nextKey = 1;

/** The world matrix (and identity flag) last sent to the module for each kept key: a call sends only the ones that changed. */
const sentMatrix = new Map<number, { m: Float64Array; identity: boolean }>();

/** The groups go once no keyed call has asked for one for a while (heldRest.ts); the next holds them, and sends their matrices, again. */
const resting = new RestingKeys(DROP_OP, () => sentMatrix.clear());

/** A key for one group the module keeps (its runs and positions): one per merged group, never reused. */
export function newHeldSetKey(): number {
  return nextKey++;
}

/** The unregister token of each key that has an owner (watchHeldSet). */
const tokens = new Map<number, object>();

/**
 * Drops a key's copy when its owner is collected without dropHeldSet. A drop removes the token first, so a key is
 * never dropped twice.
 */
const registry = new FinalizationRegistry<number>((key) => {
  if (tokens.delete(key)) {
    sentMatrix.delete(key);
    resting.gone(key);
    wasm.call(DROP_OP, [key]);
  }
});

/**
 * Ties a key's kept copy to the group that owns it: when the group is collected without dropHeldSet, the copy is dropped.
 * Holding stays lazy: nothing is kept until a keyed call asks.
 */
export function watchHeldSet(owner: object, key: number): void {
  const token = {};
  tokens.set(key, token);
  registry.register(owner, key, token);
}

/** Lets the module drop what it keeps under key (nothing when it keeps nothing there). Unregisters the owner's safety net first. */
export function dropHeldSet(key: number): void {
  const token = tokens.get(key);
  if (token) {
    registry.unregister(token);
    tokens.delete(key);
  }
  sentMatrix.delete(key);
  resting.gone(key);
  wasm.call(DROP_OP, [key]);
}

/** A group the module may keep under `key`: load gives its runs and positions, and is called only when they must be kept. */
export interface KeyedRunSet {
  readonly key: number;
  readonly load: () => RunSet;
}

/** A face group the module may keep, with its world matrix as it is now (THREE's Matrix4.elements) and whether that is the identity. */
export interface KeyedWorldSet extends KeyedRunSet {
  readonly matrix: ArrayLike<number>;
  readonly identity: boolean;
}

/** Keeps a group's runs and positions in the module under its key. */
function holdSet(s: KeyedRunSet): void {
  const { runs, xyz } = s.load();
  sentMatrix.delete(s.key);
  // a big group goes in pieces (holdStart, holdPart): one message that size would leave the module about 3 times its
  // size in memory (the room a call reserves for its input); the pieces are views of the group, so nothing is copied here
  if (runs.length + xyz.length <= HOLD_WHOLE) {
    if (wasm.call(HOLD_OP, [s.key, runs, xyz]) === NO_WASM) return;
  } else {
    if (wasm.call(HOLD_START_OP, [s.key, runs.length, xyz.length]) === NO_WASM) return;
    for (let i = 0; i < runs.length; i += HOLD_PIECE) {
      if (wasm.call(HOLD_PART_OP, [s.key, 0, runs.subarray(i, i + HOLD_PIECE)]) === NO_WASM) return;
    }
    for (let i = 0; i < xyz.length; i += HOLD_PIECE) {
      if (wasm.call(HOLD_PART_OP, [s.key, 1, xyz.subarray(i, i + HOLD_PIECE)]) === NO_WASM) return;
    }
  }
  resting.held(s.key);
}

/** The most numbers of a group sent in one call when it is held (holdPart): 256K, 1 MB of positions or of runs. */
const HOLD_PIECE = 1 << 18;
/** A group of up to this many numbers is held in one call (its room is 4 times that, once); bigger ones in pieces. */
const HOLD_WHOLE = 1 << 20;

/** Whether a set's matrix or identity flag differs from the one last sent for its key (or none was sent). */
function matrixChanged(s: KeyedWorldSet): boolean {
  const sent = sentMatrix.get(s.key);
  if (!sent || sent.identity !== s.identity) return true;
  for (let i = 0; i < 16; i++) if (sent.m[i] !== s.matrix[i]) return true;
  return false;
}

/**
 * Sends the matrices that changed since they were last sent (all of them when all is set) to be kept under their keys
 * (4009). Answer true when they are kept, false when the module does not keep one of the sets, NO_WASM when it is not in use.
 */
function sendMatrices(sets: readonly KeyedWorldSet[], all: boolean): boolean | typeof NO_WASM {
  const changed = all ? sets : sets.filter(matrixChanged);
  if (changed.length === 0) return true;
  const out = wasm.call(MATRIX_HELD_OP, packWorld(changed));
  if (out === NO_WASM) return NO_WASM;
  if (out !== 1) return false;
  for (const s of changed) sentMatrix.set(s.key, { m: Float64Array.from(s.matrix), identity: s.identity });
  return true;
}

/**
 * Asks an object-triangles op over kept sets (4007, given the object in rest): the matrices that changed go to the module
 * first. A module that does not keep one set, or its matrix, answers -1; then every set is held again with its matrix and
 * asked once more. NO_WASM when the module is not in use or cannot answer.
 */
function askWorld(op: number, sets: readonly KeyedWorldSet[], rest: unknown[]): unknown {
  resting.asked();
  const keys = Float64Array.from(sets, (s) => s.key);
  let all = false;
  for (;;) {
    const sent = sendMatrices(sets, all);
    if (sent === NO_WASM) return NO_WASM;
    if (sent) {
      const out = wasm.call(op, [keys, ...rest]);
      if (out === NO_WASM || typeof out !== "number") return out;
    }
    if (all) return NO_WASM;
    for (const s of sets) holdSet(s);
    all = true;
  }
}

/**
 * Asks the module about kept groups: the answer, or NO_WASM when the module is not in use or cannot answer. A module that
 * does not keep one of the keys answers -1; then every group of the call is held again and asked once more.
 */
function askKept(op: number, args: unknown[], sets: readonly KeyedRunSet[]): unknown {
  resting.asked();
  let out = wasm.call(op, args);
  if (typeof out === "number") {
    for (const s of sets) holdSet(s);
    out = wasm.call(op, args);
  }
  return typeof out === "number" ? NO_WASM : out;
}

/** The keys, the matrices (16 numbers a set, flat) and the identity flags of the sets, as the keyed world ops take them. */
function packWorld(sets: readonly KeyedWorldSet[]): [Float64Array, Float64Array, Uint8Array] {
  const keys = new Float64Array(sets.length);
  const mats = new Float64Array(16 * sets.length);
  const identity = new Uint8Array(sets.length);
  for (let k = 0; k < sets.length; k++) {
    const s = sets[k]!;
    keys[k] = s.key;
    mats.set(s.matrix, 16 * k);
    identity[k] = s.identity ? 1 : 0;
  }
  return [keys, mats, identity];
}

/** The copying sets of a keyed world call, for when the module does not answer by key (loads and matrices as the copying ops take them). */
function copyWorld(sets: readonly KeyedWorldSet[]): WorldSet[] {
  return sets.map((s) => ({ ...s.load(), matrix: Float64Array.from(s.matrix), identity: s.identity }));
}

/**
 * The picked faces and edge segments of kept groups (4006), the same as gatherSelection gives: the module's answer, else
 * the copying op, else TypeScript. A selection change sends only the keys and the pick.
 */
export function gatherSelectionKeyed(faces: readonly KeyedRunSet[], edges: readonly KeyedRunSet[], pick: PickState, cap: number): [Float32Array, Float32Array] {
  const keys = (sets: readonly KeyedRunSet[]): Float64Array => Float64Array.from(sets, (s) => s.key);
  const out = askKept(GATHER_HELD_OP, [keys(faces), keys(edges), pick.visible, pick.chosen, pick.parts, cap], [...faces, ...edges]);
  if (out === NO_WASM) return gatherSelection(faces.map((s) => s.load()), edges.map((s) => s.load()), pick, cap);
  return out as [Float32Array, Float32Array];
}

/**
 * Every triangle of object obj's runs as world corners, over kept groups (4007), the same as objectCorners gives: the
 * module's answer, else the copying op, else TypeScript. Each set's matrix is the one it has now.
 */
export function objectCornersKeyed(sets: readonly KeyedWorldSet[], obj: number): Float32Array {
  // the module lists the sets that hold obj (4010), so only those are compared and sent; the rest are never touched
  const keys = new Float64Array(sets.length);
  for (let i = 0; i < sets.length; i++) keys[i] = sets[i]!.key;
  resting.asked();
  let at = wasm.call(OBJECT_SETS_OP, [keys, obj]);
  if (typeof at === "number") {
    for (const s of sets) holdSet(s);
    at = wasm.call(OBJECT_SETS_OP, [keys, obj]);
  }
  if (at === NO_WASM || typeof at === "number") return objectCorners(copyWorld(sets), obj);
  const holding = (at as number[]).map((i) => sets[i]!);
  if (holding.length === 0) return new Float32Array(0);
  const out = askWorld(OBJECT_HELD_OP, holding, [obj]);
  if (out === NO_WASM) return objectCorners(copyWorld(holding), obj);
  return out as Float32Array;
}

/**
 * The first triangle of object obj whose world corners match corners, over kept groups (4008), the same as cornersMatch
 * gives (its set an index into sets): the module's answer, else the copying op, else TypeScript.
 */
export function cornersMatchKeyed(sets: readonly KeyedWorldSet[], obj: number, corners: ArrayLike<number>): CornersMatch | null {
  const [keys, mats, identity] = packWorld(sets);
  const c = new Float64Array(9).fill(NaN);
  for (let i = 0; i < 9 && i < corners.length; i++) c[i] = corners[i]!;
  const out = askKept(MATCH_HELD_OP, [keys, mats, identity, obj, c], sets);
  if (out === NO_WASM) return cornersMatch(copyWorld(sets), obj, corners);
  const f = out as number[];
  if (f.length === 0) return null;
  return { set: f[0]!, t: f[1]!, world: Float32Array.from(f.slice(2)) };
}

