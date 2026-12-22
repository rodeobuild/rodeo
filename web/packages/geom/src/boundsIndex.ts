// The editor's bounds passes over drawn objects, as flat arrays: the packed boxes a redraw culls by (packShownBoxes), the
// redraw's cull (touchMask), a box select's bounds stage (rectMask) and a click's candidate stage (pickMask). No editor, DOM
// or store imports. The editor flattens each object's boxes into these arrays, keeps every flag and callback it had (class
// pickable, hidden, locked, accept) in its own loop, and reads the answer back in object order. Each function gives the
// answer element for element that the loop it replaces gave (the comment on each). Each has a TypeScript body (the *Ts
// name) and, where the module has the op (module 50 in ../rust/src/bounds.rs: ops 5000 to 5003), a call through
// geom.wasm that falls back to that body when no module is in use.

import { NO_WASM } from "@rodeo.build/format";
import { RestingKeys } from "./heldRest.ts";
import { wasm } from "./wasm.ts";

const PACK_OP = 5000;
const TOUCH_OP = 5001;
const RECT_OP = 5002;
const PICK_OP = 5003;
const HOLD_OP = 5004;
const DROP_OP = 5005;
const TOUCH_HELD_OP = 5006;
const PICK_HELD_OP = 5007;

let nextKey = 1;

/**
 * A key for one held copy of a layer's boxes (a cull index's, or a click's pick bounds): one per index build, never
 * reused, so a module that lost a copy can only answer "not held", never someone else's boxes.
 */
export function newHeldKey(): number {
  return nextKey++;
}

/** Keeps a layer's boxes (and pick flags) in the module under `key`, replacing what was kept under it. */
function holdLayer(key: number, boxes: Float64Array, flags?: Float64Array): void {
  if (wasm.call(HOLD_OP, flags ? [key, boxes, flags] : [key, boxes]) !== NO_WASM) resting.held(key);
}

/** The layers go once nothing has been drawn or clicked for a while (heldRest.ts); the next call holds its layer again. */
const resting = new RestingKeys(DROP_OP);

/**
 * The unregister token of each key that has an owner (watchHeldLayer). The registry is keyed by the token, not the owner,
 * so the token map keeps no owner alive.
 */
const tokens = new Map<number, object>();

/**
 * Drops a key's copy in the module when its owner is collected without an explicit drop. A drop removes the token first,
 * so a key is never dropped twice.
 */
const registry = new FinalizationRegistry<number>((key) => {
  if (!tokens.delete(key)) return;
  resting.gone(key);
  wasm.call(DROP_OP, [key]);
});

/**
 * Ties a key's held copy to the object that holds it (a cull index, a pick bounds): when that object is collected
 * without dropHeldLayer, the copy is dropped by the registry. Holding stays lazy: nothing is kept until a call asks by key.
 */
export function watchHeldLayer(owner: object, key: number): void {
  const token = {};
  tokens.set(key, token);
  registry.register(owner, key, token);
}

/** Lets the module drop what it keeps under `key` (nothing when it keeps nothing there). Unregisters the owner's safety net first. */
export function dropHeldLayer(key: number): void {
  const token = tokens.get(key);
  if (token) {
    registry.unregister(token);
    tokens.delete(key);
  }
  resting.gone(key);
  wasm.call(DROP_OP, [key]);
}

/**
 * Asks the module about a held layer: the answer, or NO_WASM when the module is not in use or cannot answer. A module
 * that does not hold `key` answers -1; then the layer is held again (from the arrays the caller has) and asked once more.
 */
function askHeld(op: number, key: number, args: unknown[], hold: () => void): unknown {
  resting.asked();
  let out = wasm.call(op, [key, ...args]);
  if (typeof out === "number") {
    hold();
    out = wasm.call(op, [key, ...args]);
  }
  return typeof out === "number" ? NO_WASM : out;
}

/** A box as the editor's BBox: x0, y0 at the low corner, x1, y1 at the high one. */
export interface Rect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Packed boxes: `kept` lists the positions (in the input order) of the objects that have a box, `boxes` their four numbers each. */
export interface PackedBoxes {
  readonly kept: Float64Array;
  readonly boxes: Float64Array;
}

/** Flags of a click's candidate: the kind bits (0 nothing, 1 plan lines only, 2 a shape), and bits for a clip, a geometry box, a light. */
export const PICK_PLAN_LINES = 1;
export const PICK_SHAPE = 2;
export const PICK_KIND = 3;
export const PICK_CLIP = 4;
export const PICK_GEOM = 8;
export const PICK_LIGHT = 16;

/**
 * The boxes each object shows, packed: `has[i]` is 1 when object i has a box `boxes[4i..4i+3]`, and `clipOn[i]` is 1 when it is
 * cropped to the box `clips[4i..4i+3]` (its viewport). The shown box is the box, cropped to the clip, and an object whose crop is
 * empty is left out (scene.ts's shownBox, then cullIndex's loop over the objects).
 */
export function packShownBoxes(has: Float64Array, boxes: Float64Array, clipOn: Float64Array, clips: Float64Array): PackedBoxes {
  const out = wasm.call(PACK_OP, [has, boxes, clipOn, clips]);
  if (out === NO_WASM) return packShownBoxesTs(has, boxes, clipOn, clips);
  const [kept, packed] = out as [Float64Array, Float64Array];
  return { kept, boxes: packed };
}

/** packShownBoxes' TypeScript body (the editor's cullIndex loop before it moved). */
export function packShownBoxesTs(
  has: ArrayLike<number>,
  boxes: ArrayLike<number>,
  clipOn: ArrayLike<number>,
  clips: ArrayLike<number>,
): PackedBoxes {
  const n = has.length;
  const kept = new Float64Array(n);
  const out = new Float64Array(n * 4);
  let m = 0;
  for (let i = 0; i < n; i++) {
    if (!has[i]) continue;
    const k = 4 * i;
    let x0 = boxes[k];
    let y0 = boxes[k + 1];
    let x1 = boxes[k + 2];
    let y1 = boxes[k + 3];
    if (clipOn[i]) {
      const x0c = Math.max(x0, clips[k]);
      const y0c = Math.max(y0, clips[k + 1]);
      const x1c = Math.min(x1, clips[k + 2]);
      const y1c = Math.min(y1, clips[k + 3]);
      if (!(x0c <= x1c && y0c <= y1c)) continue;
      x0 = x0c;
      y0 = y0c;
      x1 = x1c;
      y1 = y1c;
    }
    const j = 4 * m;
    out[j] = x0;
    out[j + 1] = y0;
    out[j + 2] = x1;
    out[j + 3] = y1;
    kept[m] = i;
    m++;
  }
  return { kept: kept.subarray(0, m), boxes: out.subarray(0, 4 * m) };
}

/**
 * The redraw's cull: 1 for each packed box that touches `r` (boxTouches with no offset: its x1 reaches r's x0 and so on),
 * 0 for the rest. Boxes are four numbers each, in the order cullIndex packed them.
 */
export function touchMask(boxes: Float64Array, r: Rect, key = 0): ArrayLike<number> {
  const window = Float64Array.of(r.x0, r.y0, r.x1, r.y1);
  if (key) {
    const held = askHeld(TOUCH_HELD_OP, key, [window], () => holdLayer(key, boxes));
    if (held !== NO_WASM) return held as ArrayLike<number>;
  }
  const out = wasm.call(TOUCH_OP, [boxes, window]);
  return out === NO_WASM ? touchMaskTs(boxes, r) : (out as ArrayLike<number>);
}

/** touchMask's TypeScript body (renderer.ts's boxTouches, run once per object). */
export function touchMaskTs(boxes: ArrayLike<number>, r: Rect): Uint8Array {
  const n = boxes.length >> 2;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = 4 * i;
    out[i] = boxes[k + 2] >= r.x0 && boxes[k] <= r.x1 && boxes[k + 3] >= r.y0 && boxes[k + 1] <= r.y1 ? 1 : 0;
  }
  return out;
}

/**
 * A box select's bounds stage: 1 for each object whose box is usable (`ok[i]`: visible and with a box) and that the
 * rectangle takes, crossing (the box touches r, bboxIntersects) or window (the box lies inside r, bboxInside).
 */
export function rectMask(boxes: Float64Array, ok: Float64Array, r: Rect, crossing: boolean): ArrayLike<number> {
  const out = wasm.call(RECT_OP, [boxes, ok, Float64Array.of(r.x0, r.y0, r.x1, r.y1), Float64Array.of(crossing ? 1 : 0)]);
  return out === NO_WASM ? rectMaskTs(boxes, ok, r, crossing) : (out as ArrayLike<number>);
}

/** rectMask's TypeScript body (topIdsInRect's loop over the entries, with geom's bboxIntersects and bboxInside). */
export function rectMaskTs(boxes: ArrayLike<number>, ok: ArrayLike<number>, r: Rect, crossing: boolean): Uint8Array {
  const n = ok.length;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    const k = 4 * i;
    const x0 = boxes[k];
    const y0 = boxes[k + 1];
    const x1 = boxes[k + 2];
    const y1 = boxes[k + 3];
    const hit = crossing
      ? x0 <= r.x1 && x1 >= r.x0 && y0 <= r.y1 && y1 >= r.y0
      : x0 >= r.x0 && x1 <= r.x1 && y0 >= r.y0 && y1 <= r.y1;
    out[i] = hit ? 1 : 0;
  }
  return out;
}

/**
 * A click's candidate stage: 1 for each object whose box does not put the point out of reach, 0 for the rest. The flags
 * (PICK_*) say what each object tests: kind 0 never hits (no shape or plan lines, or a shape with no geometry), kind 1 is a
 * mesh's plan lines (only the clip is tested), kind 2 a shape (the clip, then its geometry box within `reach`: `ring` for a
 * light, `tol` otherwise). `boxes` holds eight numbers each: the clip box then the geometry box.
 */
export function pickMask(boxes: Float64Array, flags: Float64Array, px: number, py: number, tol: number, ring: number, key = 0): ArrayLike<number> {
  const head = Float64Array.of(px, py, tol, ring);
  if (key) {
    const held = askHeld(PICK_HELD_OP, key, [head], () => holdLayer(key, boxes, flags));
    if (held !== NO_WASM) return held as ArrayLike<number>;
  }
  const out = wasm.call(PICK_OP, [boxes, flags, head]);
  return out === NO_WASM ? pickMaskTs(boxes, flags, px, py, tol, ring) : (out as ArrayLike<number>);
}

/** pickMask's TypeScript body (hittest.ts's outside tests, as hitsObject ran them before the stage moved). */
export function pickMaskTs(boxes: ArrayLike<number>, flags: ArrayLike<number>, px: number, py: number, tol: number, ring: number): Uint8Array {
  const n = flags.length;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const f = flags[i];
    const kind = f & PICK_KIND;
    if (kind === 0) continue;
    const k = 8 * i;
    if (f & PICK_CLIP && outsideBox(px, py, boxes, k, tol)) continue;
    if (kind === 1) {
      out[i] = 1;
      continue;
    }
    if (f & PICK_GEOM && outsideBox(px, py, boxes, k + 4, f & PICK_LIGHT ? ring : tol)) continue;
    out[i] = 1;
  }
  return out;
}

/** True when (px, py) is farther than `tol` outside the box of four numbers at k (hittest.ts's outside). */
function outsideBox(px: number, py: number, boxes: ArrayLike<number>, k: number, tol: number): boolean {
  return px < boxes[k] - tol || px > boxes[k + 2] + tol || py < boxes[k + 1] - tol || py > boxes[k + 3] + tol;
}
