// The object snap's grids kept in geom.wasm (module 14, ops 1401 to 1409, snapheld.rs). The module makes a layer's snap
// points and edges from the flat shapes, keeps them in the cell grids BoxGrid (snapGrid.ts) builds, and updates them
// edit by edit as BoxGrid.update does, so the TypeScript keeps only the item ids each layer's snaps have. A query asks
// the module for the candidates near the cursor, in BoxGrid.query's order, and the owners the caller leaves out are
// set in the module (the skip set is sent again only when its signature changes). The module answers the number -1
// for a key it does not keep; the caller then rebuilds the snaps from the drawing.
//
// The copy's owners are numbered here: an owner string gets the next index when a flat first names it. A reset or a
// drop frees the items; a drop releases the module's held count and a FinalizationRegistry drops a key whose holder is
// collected (an explicit drop unregisters it).

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { packFlats, type FlatShape } from "./snapGrid.ts";

const NEW_OP = 1401;
const SKIP_OP = 1402;
const UPDATE_OP = 1403;
const QUERY_OP = 1404;
const DROP_OP = 1405;
const POINTS_OP = 1406;
const EDGES_OP = 1407;
const ITEMS_OP = 1408;
const RESET_OP = 1409;
const GESTURE_OP = 1410;

/** One pointer move's candidates: the points in the window (x, y, kind per point) and op 1400's answer for the head. */
export interface GestureAnswer {
  readonly points: ArrayLike<number>;
  readonly answer: ArrayLike<number>;
}

let nextKey = 1;

/** Drops a key whose holder was collected without an explicit drop. */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

/** Whether the module answers (a snap grid of its own is then kept in it). */
export function moduleInUse(): boolean {
  return wasm.inUse();
}

/** The item ids of a batch of flat shapes, with where each flat's points and edges start (pointAt and edgeAt, n + 1). */
export interface HeldItems {
  readonly points: number[];
  readonly pointAt: Int32Array;
  readonly edges: number[];
  readonly edgeAt: Int32Array;
}

function sameSig(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** One layer set's grids in the module: the points and the edges under one key. */
export class HeldSnaps {
  private key = 0;
  private token: object | null = null;
  /** the owner of each owner index */
  private owners: string[] = [];
  private ownerIndex = new Map<string, number>();
  /** the signature the module's skip set was made for, or null when it holds none for the current owners */
  private skipFor: readonly unknown[] | null = null;

  /** Keeps an empty pair of grids under a new key (when none is kept). False when no module answers. */
  open(): boolean {
    if (this.key) return true;
    const key = nextKey++;
    if (wasm.call(NEW_OP, [key]) === NO_WASM) return false;
    this.key = key;
    this.token = {};
    registry.register(this, key, this.token);
    return true;
  }

  /** Lets the module drop the pair (its items and its held count). */
  drop(): void {
    const key = this.key;
    if (!key) return;
    this.key = 0;
    this.owners = [];
    this.ownerIndex.clear();
    this.skipFor = null;
    if (this.token) registry.unregister(this.token);
    this.token = null;
    wasm.call(DROP_OP, [key]);
  }

  /** Both grids become BoxGrid.build of nothing; the items are freed. False when the module lost the pair. */
  reset(): boolean {
    if (!this.key) return true;
    return wasm.call(RESET_OP, [this.key]) === 1;
  }

  /** Makes the items of `flats` (snapsOf's answer, as ids). They are in no grid until update puts them there. Null when the module cannot answer. */
  items(flats: readonly FlatShape[]): HeldItems | null {
    const ownerOf = Float64Array.from(flats, (f) => this.ownerNumber(f.owner));
    const [kinds, counts, flags, xy, arcs, extraCounts, extraXy] = packFlats(flats);
    const out = wasm.call(ITEMS_OP, [this.key, ownerOf, kinds, counts, flags, xy, arcs, extraCounts, extraXy]);
    if (typeof out === "number" || out === NO_WASM) return null;
    const [pid, pointAt, eid, edgeAt] = out as Float64Array[];
    return { points: Array.from(pid), pointAt: Int32Array.from(pointAt), edges: Array.from(eid), edgeAt: Int32Array.from(edgeAt) };
  }

  /** The grids take out `goneX` and put in `addedX` (BoxGrid.update, for points and for edges). False when the module lost the pair. */
  update(gonePoints: readonly number[], addedPoints: readonly number[], goneEdges: readonly number[], addedEdges: readonly number[]): boolean {
    const out = wasm.call(UPDATE_OP, [
      this.key,
      Float64Array.from(gonePoints),
      Float64Array.from(addedPoints),
      Float64Array.from(goneEdges),
      Float64Array.from(addedEdges),
    ]);
    return out === 1;
  }

  /** op 1400's answer (fifteen numbers) for the edges near the cursor's head, the skipped owners left out. Null when the module cannot answer. */
  answer(head: Float64Array, sig: readonly unknown[], skipped: (owner: string) => boolean): ArrayLike<number> | null {
    if (!this.ready(sig, skipped)) return null;
    const out = wasm.call(QUERY_OP, [this.key, head]);
    return typeof out === "number" || out === NO_WASM ? null : (out as ArrayLike<number>);
  }

  /**
   * One pointer move in one call (op 1410): the points in the window and the answer for the head, which the module builds
   * from `head` (x, y, r, scale, from flag, from x, from y, want intersection, want nearest) with its own noPointHit, as
   * packEdgeHead does; `flags` are the kinds that are on (end, mid, centre) and whether an answer is wanted. Null when the
   * module cannot answer.
   */
  gesture(
    win: readonly [number, number, number, number],
    head: ArrayLike<number>,
    flags: readonly [boolean, boolean, boolean, boolean],
    sig: readonly unknown[],
    skipped: (owner: string) => boolean,
  ): GestureAnswer | null {
    if (!this.ready(sig, skipped)) return null;
    const out = wasm.call(GESTURE_OP, [
      this.key,
      Float64Array.from(win),
      Float64Array.from(head),
      Float64Array.from(flags, (f) => (f ? 1 : 0)),
    ]);
    if (typeof out === "number" || out === NO_WASM) return null;
    const [points, answer] = out as [ArrayLike<number>, ArrayLike<number>];
    return { points, answer };
  }

  /** The points in the window, in query order, as x, y and kind (0 end, 1 mid, 2 center) per point; the skipped owners left out. Null when the module cannot answer. */
  points(x0: number, y0: number, x1: number, y1: number, sig: readonly unknown[], skipped: (owner: string) => boolean): Float64Array | null {
    if (!this.ready(sig, skipped)) return null;
    const out = wasm.call(POINTS_OP, [this.key, Float64Array.of(x0, y0, x1, y1), 1]);
    return typeof out === "number" || out === NO_WASM ? null : (out as Float64Array);
  }

  /** The edges in the window, in query order, as packEdges' seven numbers each (no owner left out). Null when the module cannot answer. */
  edges(x0: number, y0: number, x1: number, y1: number): Float64Array | null {
    const out = wasm.call(EDGES_OP, [this.key, Float64Array.of(x0, y0, x1, y1), 0]);
    return typeof out === "number" || out === NO_WASM ? null : (out as Float64Array);
  }

  /** The index of an owner, given the next one when it is new (which asks for the skip set again). */
  private ownerNumber(owner: string): number {
    let k = this.ownerIndex.get(owner);
    if (k === undefined) {
      k = this.owners.length;
      this.owners.push(owner);
      this.ownerIndex.set(owner, k);
      this.skipFor = null;
    }
    return k;
  }

  /** Sets the module's skip set when its signature changed: the owners `skipped` names. False when the module lost the pair. */
  private ready(sig: readonly unknown[], skipped: (owner: string) => boolean): boolean {
    if (this.skipFor !== null && sameSig(this.skipFor, sig)) return true;
    const list: number[] = [];
    this.owners.forEach((owner, i) => {
      if (skipped(owner)) list.push(i);
    });
    if (wasm.call(SKIP_OP, [this.key, Float64Array.from(list)]) !== 1) return false;
    this.skipFor = sig.slice();
    return true;
  }
}
