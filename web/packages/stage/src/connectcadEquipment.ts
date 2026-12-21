// The sums behind ConnectCAD's equipment items and rack frames (connectcad/equipmentItem.ts): whether units of a rack's
// side are free for an item, which equipment a pointer is on, each item's outline in plan, and the unit below the
// lowest item under a rack. Pure: the editor reads each item's placement from the drawing and hands these the numbers.
// The module (stage.wasm module 57, ops 5701 to 5704, rust/src/connectcad_equipment.rs) takes the numbers; the ...Ts
// functions are the bodies that run without it.

import { NO_WASM } from "@rodeo.build/format";
import { HeldList } from "./heldList.ts";
import { wasm } from "./wasm.ts";

/** EAR in rackShapes.ts: how far an item's outline reaches out in front of its frame. */
const EAR = 25;

/** A point in plan, mm. */
export interface Point2 {
  readonly x: number;
  readonly y: number;
}

/** The units an item takes on a rack's side: from unit `u` up, `units` tall; `half` for a half-width item. */
export interface TakenUnits {
  readonly u: number;
  readonly units: number;
  readonly half: boolean;
}

/** An item in plan: its placement (the pose of its front-left corner), its width, its depth, and whether it is a rack frame. */
export interface PlannedItem {
  readonly at: Point2;
  readonly angle: number;
  readonly width: number;
  readonly depth: number;
  readonly frame: boolean;
}

/** The point of a rack frame or equipment in the plan, from its pose: a point in its own frame (before rotating by the angle). */
export function toWorldPlan(at: Point2, angle: number, qx: number, qy: number): Point2 {
  const t = (angle * Math.PI) / 180;
  return { x: at.x + qx * Math.cos(t) - qy * Math.sin(t), y: at.y + qx * Math.sin(t) + qy * Math.cos(t) };
}

/** Whether units `u` up (`units` tall, half-width or not) are free among the units taken on a side of a rack. */
export function freeAt(taken: readonly TakenUnits[], u: number, units: number, half: boolean): boolean {
  // the fast lane's input: the taken units, three numbers each, then the query
  const flat = new Float64Array(3 * taken.length + 3);
  taken.forEach((t, k) => {
    flat[3 * k] = t.u;
    flat[3 * k + 1] = t.units;
    flat[3 * k + 2] = t.half ? 1 : 0;
  });
  const base = 3 * taken.length;
  flat[base] = u;
  flat[base + 1] = units;
  flat[base + 2] = half ? 1 : 0;
  const got = wasm.fastNumber(5701, flat);
  if (got === NO_WASM) return freeAtTs(taken, u, units, half);
  return got === 1;
}

export function freeAtTs(taken: readonly TakenUnits[], u: number, units: number, half: boolean): boolean {
  const hit = taken.filter((t) => t.u >= 1 && t.u < u + units && u < t.u + t.units);
  return hit.length === 0 || (half && hit.length === 1 && hit[0].half && hit[0].u === u);
}

/**
 * The item a pointer is on, by its outline in plan: an item before a rack frame it's in, the smallest when several
 * do. Returns its index in `items`, or -1 for none.
 */
export function hitEquipment(items: readonly PlannedItem[], p: Point2): number {
  // the fast lane's input: the items, six numbers each, then the point
  const flat = new Float64Array(6 * items.length + 2);
  items.forEach((i, k) => {
    flat[6 * k] = i.at.x;
    flat[6 * k + 1] = i.at.y;
    flat[6 * k + 2] = i.angle;
    flat[6 * k + 3] = i.width;
    flat[6 * k + 4] = i.depth;
    flat[6 * k + 5] = i.frame ? 1 : 0;
  });
  flat[6 * items.length] = p.x;
  flat[6 * items.length + 1] = p.y;
  const got = wasm.fastNumber(5702, flat);
  if (got === NO_WASM) return hitEquipmentTs(items, p);
  return got;
}

/**
 * The items as the module's held list (eight numbers each: the placement, width, depth, the frame flag, then the cos and sin
 * of the item's turn as hitEquipmentTs takes them, so the module does no trigonometry per query). Made only when the module
 * first holds the list.
 */
function itemNumbers(items: readonly PlannedItem[]): Float64Array {
  const flat = new Float64Array(8 * items.length);
  items.forEach((i, k) => {
    const t = (-i.angle * Math.PI) / 180;
    flat[8 * k] = i.at.x;
    flat[8 * k + 1] = i.at.y;
    flat[8 * k + 2] = i.angle;
    flat[8 * k + 3] = i.width;
    flat[8 * k + 4] = i.depth;
    flat[8 * k + 5] = i.frame ? 1 : 0;
    flat[8 * k + 6] = Math.cos(t);
    flat[8 * k + 7] = Math.sin(t);
  });
  return flat;
}

/** The taken units as the module's held list (freeAt's numbers, three each). */
function takenNumbers(taken: readonly TakenUnits[]): Float64Array {
  const flat = new Float64Array(3 * taken.length);
  taken.forEach((t, k) => {
    flat[3 * k] = t.u;
    flat[3 * k + 1] = t.units;
    flat[3 * k + 2] = t.half ? 1 : 0;
  });
  return flat;
}

/** A cached item list, held in the module: its HeldList is kept as long as the list is (its owner drops it when it is replaced). */
export function heldItems(items: readonly PlannedItem[]): HeldList {
  return new HeldList(() => itemNumbers(items));
}

/** A cached rack's taken units, held in the module (as heldItems). */
export function heldTaken(taken: readonly TakenUnits[]): HeldList {
  return new HeldList(() => takenNumbers(taken));
}

const HIT_IN = new Float64Array(3);
const FREE_IN = new Float64Array(5);

/** hitEquipment over a held list (heldItems of `items`): the point's query alone is sent. Falls back to the TypeScript body. */
export function hitEquipmentHeld(list: HeldList, items: readonly PlannedItem[], p: Point2): number {
  HIT_IN[1] = p.x;
  HIT_IN[2] = p.y;
  const got = list.ask(5707, HIT_IN); // the module answers the index plus one (0 for none)
  if (got === NO_WASM) return hitEquipmentTs(items, p);
  return got - 1;
}

/**
 * freeAt over a held rack list (heldTaken of `taken`), with the run at index `skip` left out (-1 for none): the query alone
 * is sent. Falls back to the TypeScript body over the same runs.
 */
export function freeAtHeld(list: HeldList, taken: readonly TakenUnits[], u: number, units: number, half: boolean, skip: number): boolean {
  FREE_IN[1] = u;
  FREE_IN[2] = units;
  FREE_IN[3] = half ? 1 : 0;
  FREE_IN[4] = skip;
  const got = list.ask(5708, FREE_IN);
  if (got === NO_WASM) return freeAtTs(taken.filter((_, k) => k !== skip), u, units, half);
  return got === 1;
}

export function hitEquipmentTs(items: readonly PlannedItem[], p: Point2): number {
  let best = -1;
  let bestFrame = false;
  let bestArea = 0;
  for (let index = 0; index < items.length; index++) {
    const i = items[index];
    // in its own frame: across from its front's middle, back into its depth (and a little in front)
    const t = (-i.angle * Math.PI) / 180;
    const [dx, dy] = [p.x - i.at.x, p.y - i.at.y];
    const q = { x: dx * Math.cos(t) - dy * Math.sin(t), y: dx * Math.sin(t) + dy * Math.cos(t) };
    if (Math.abs(q.x) > i.width / 2 || q.y < -EAR || q.y > i.depth) continue;
    const area = i.width * i.depth;
    // equipment before a frame it's in, then the smallest
    if (best < 0 || (bestFrame && !i.frame) || (bestFrame === i.frame && area < bestArea)) {
      best = index;
      bestFrame = i.frame;
      bestArea = area;
    }
  }
  return best;
}

/** Each item's outline in plan: the four corners, front-left first, from its pose and its width and depth. */
// outlinesOf's kept input and answer (made again only when the item count changes): the fast lane writes into them
let OUTLINES_IN = new Float64Array(0);
let OUTLINES_OUT = new Float64Array(0);

export function outlinesOf(items: readonly PlannedItem[]): Point2[][] {
  const n = items.length;
  if (OUTLINES_IN.length !== 6 * n) OUTLINES_IN = new Float64Array(6 * n);
  if (OUTLINES_OUT.length !== 8 * n) OUTLINES_OUT = new Float64Array(8 * n);
  const table = OUTLINES_IN;
  // each item's placement, the cosine and sine of its angle (the same Math calls toWorldPlan makes), its width and depth
  for (let k = 0; k < n; k++) {
    const i = items[k]!;
    const at = 6 * k;
    const t = (i.angle * Math.PI) / 180;
    table[at] = i.at.x;
    table[at + 1] = i.at.y;
    table[at + 2] = Math.cos(t);
    table[at + 3] = Math.sin(t);
    table[at + 4] = i.width;
    table[at + 5] = i.depth;
  }
  const k0 = wasm.fastInto(5703, table, OUTLINES_OUT);
  if (k0 < 0) return outlinesOfTs(items);
  // the answer's eight numbers a piece, read straight into its four corners (no corner list made in between)
  const f = OUTLINES_OUT;
  const out: Point2[][] = new Array(n);
  for (let k = 0; k < n; k++) {
    const o = 8 * k;
    out[k] = [
      { x: f[o]!, y: f[o + 1]! },
      { x: f[o + 2]!, y: f[o + 3]! },
      { x: f[o + 4]!, y: f[o + 5]! },
      { x: f[o + 6]!, y: f[o + 7]! },
    ];
  }
  return out;
}

export function outlinesOfTs(items: readonly PlannedItem[]): Point2[][] {
  return items.map((i) => {
    const w = i.width / 2;
    const d = i.depth;
    return [
      toWorldPlan(i.at, i.angle, -w, 0),
      toWorldPlan(i.at, i.angle, w, 0),
      toWorldPlan(i.at, i.angle, w, d),
      toWorldPlan(i.at, i.angle, -w, d),
    ];
  });
}

/** The unit the next equipment stacked below a rack takes: the least of 0 and each item's lowest unit there. */
export function belowRackOf(lowest: readonly number[]): number {
  const got = wasm.fastNumber(5704, lowest);
  if (got === NO_WASM) return belowRackOfTs(lowest);
  return got;
}

export function belowRackOfTs(lowest: readonly number[]): number {
  return Math.min(0, ...lowest);
}
