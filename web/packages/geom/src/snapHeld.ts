// The object snap's edge query with the grid held in geom.wasm (module 14, ops 1401 to 1404). The edge grid's state
// (each edge's geometry, owner and box, and the cells as the grid lists them) is kept in the module under a key, so a
// query sends only the cursor's head and the owners to leave out when those change. The module answers op 1400's
// answer for the candidates the grid gives, element for element; snapCore's packEdges and edgeSnap stay the reference.
//
// The copy is made when a query first asks (and again after the module lost it), and the owner's skip set is sent only
// when the signature it depends on changes. The holder drops the copy when the grid changes (drop), and a
// FinalizationRegistry drops a key whose holder is collected; an explicit drop unregisters it. A key the module does not
// keep answers -1: the copy is made again and asked once more.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { packEdges } from "./snapCore.ts";
import type { BoxGrid, Edge } from "./snapGrid.ts";

const HOLD_OP = 1401;
const SKIP_OP = 1402;
const DROP_OP = 1403;
const QUERY_OP = 1404;

let nextKey = 1;

/**
 * Asks on one version of the grid before its copy is made. At 10k objects a copy costs about 2.1 ms and a held query
 * saves about 22 us on the copying query (grid.query and packEdges), so a copy pays after about 95 asks of one version;
 * a drag changes the grid every frame and never gets there. The first asks copy as before.
 */
export const HOLD_AFTER = 96;

/** Drops a key whose holder was collected without an explicit drop. */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

function sameSig(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** One edge grid's copy in the module, and the owners it was made from. */
export class HeldEdges {
  private key = 0;
  /** asks on the current grid version, before its copy is made (see HOLD_AFTER) */
  private asks = 0;
  private token: object | null = null;
  /** the owner of each owner index of the copy */
  private owners: string[] = [];
  /** the signature the module's skip set was made for, or null when it holds none for this copy */
  private skipFor: readonly unknown[] | null = null;

  /**
   * `holdAfter` is how many asks a grid version gets before its copy is made (HOLD_AFTER; 1 makes it at the first ask).
   */
  constructor(private readonly holdAfter = HOLD_AFTER) {}

  /** Lets the module drop the copy: the grid changed, so the copy is no longer its state. */
  drop(): void {
    this.asks = 0;
    const key = this.key;
    if (!key) return;
    this.key = 0;
    this.owners = [];
    this.skipFor = null;
    if (this.token) registry.unregister(this.token);
    this.token = null;
    wasm.call(DROP_OP, [key]);
  }

  /**
   * op 1400's answer (fifteen numbers) for the edges of `grid` near the cursor of `head` (snapCore's packEdgeHead), with
   * the owners `skipped` tells left out. `sig` is what `skipped` depends on: the skip set is sent again only when it
   * changes. Null when no module is in use, when the copy is not made yet (the first asks of a grid version), or when
   * the module cannot answer: the caller then runs the copying query.
   */
  answer(grid: BoxGrid<Edge>, head: Float64Array, sig: readonly unknown[], skipped: (owner: string) => boolean): ArrayLike<number> | null {
    if (!wasm.inUse()) return null;
    if (!this.key && ++this.asks < this.holdAfter) return null;
    if (!this.ready(grid, sig, skipped, false)) return null;
    let out = wasm.call(QUERY_OP, [this.key, head]);
    if (typeof out === "number") {
      // the module lost the copy: make it again and ask once more
      if (!this.ready(grid, sig, skipped, true)) return null;
      out = wasm.call(QUERY_OP, [this.key, head]);
    }
    return typeof out === "number" || out === NO_WASM ? null : (out as ArrayLike<number>);
  }

  /** Makes sure the module keeps the copy (made again when `fresh`) and the skip set for `sig`. False when it cannot. */
  private ready(grid: BoxGrid<Edge>, sig: readonly unknown[], skipped: (owner: string) => boolean, fresh: boolean): boolean {
    if (fresh || !this.key) {
      if (!this.hold(grid)) return false;
    }
    if (this.skipFor !== null && sameSig(this.skipFor, sig)) return true;
    const list: number[] = [];
    this.owners.forEach((owner, i) => {
      if (skipped(owner)) list.push(i);
    });
    const out = wasm.call(SKIP_OP, [this.key, Float64Array.from(list)]);
    if (out === NO_WASM) return false;
    // 1 when kept; -1 when the module lost the copy: made again once
    if (out !== 1) return !fresh && this.ready(grid, sig, skipped, true);
    this.skipFor = sig.slice();
    return true;
  }

  /** Keeps the grid's state in the module under a new key, replacing the copy this holder had. False when no module answers. */
  private hold(grid: BoxGrid<Edge>): boolean {
    const st = grid.state();
    const all = st.all;
    const n = all.length;
    const owners: string[] = [];
    const index = new Map<string, number>();
    const ownerOf = new Float64Array(n);
    const boxes = new Float64Array(4 * n);
    for (let i = 0; i < n; i++) {
      const e = all[i];
      let k = index.get(e.owner);
      if (k === undefined) {
        k = owners.length;
        index.set(e.owner, k);
        owners.push(e.owner);
      }
      ownerOf[i] = k;
      boxes[4 * i] = e.x0;
      boxes[4 * i + 1] = e.y0;
      boxes[4 * i + 2] = e.x1;
      boxes[4 * i + 3] = e.y1;
    }
    const key = nextKey++;
    const layout = Float64Array.of(st.origin.x, st.origin.y, st.cell, st.x0, st.y0, st.x1, st.y1, owners.length);
    const out = wasm.call(HOLD_OP, [
      key,
      layout,
      packEdges(all, () => false),
      ownerOf,
      boxes,
      Float64Array.from(st.cellKeys),
      Float64Array.from(st.cellLens),
      Float64Array.from(st.cellItems),
      Float64Array.from(st.spanning),
    ]);
    if (out === NO_WASM) return false;
    if (this.key) {
      if (this.token) registry.unregister(this.token);
      wasm.call(DROP_OP, [this.key]);
    }
    this.key = key;
    this.owners = owners;
    this.skipFor = null;
    this.token = {};
    registry.register(this, key, this.token);
    return true;
  }
}
