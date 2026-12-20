// The drawing order of a building model's drafting items, for an import whose file stacks its 2D (Archicad's Display
// Order): a stacking level and a sequence number per item, kept beside the item in a WeakMap so the item's own data is
// as it was. The import sorts its items by it (sortByDrawOrder), and app/buildingWrite.ts keeps a run of one level
// together and never writes across a change of level; an item with no order is written as before. Kept apart from the
// Archicad reader so the shared writer doesn't load it.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A drafting item's drawing order: its stacking level, then its sequence number within the level. */
export type DrawOrder = readonly [level: number, sequence: number];

const orders = new WeakMap<object, DrawOrder>();

/** Gives `item` its drawing order. */
export function setDrawOrder(item: object, order: DrawOrder): void {
  orders.set(item, order);
}

/** The drawing order of `item`, when it has one. */
export function drawOrderOf(item: object): DrawOrder | undefined {
  return orders.get(item);
}

/**
 * Sorts the items of `items` that have a drawing order by level, then sequence (stable: equal orders keep their places
 * relative to each other), in the places those items already hold; the items with none keep theirs.
 */
export function sortByDrawOrder<T extends object>(items: T[]): void {
  const keys = items.map((item) => orders.get(item) ?? null);
  const out = wasm.call(1350, [keys]);
  if (out === NO_WASM) return sortByDrawOrderTs(items);
  const { slots, from } = out as { slots: number[]; from: number[] };
  const orig = items.slice();
  slots.forEach((slot, j) => (items[slot] = orig[from[j]]));
}

export function sortByDrawOrderTs<T extends object>(items: T[]): void {
  const slots: number[] = [];
  const keyed: { item: T; at: number; key: DrawOrder }[] = [];
  items.forEach((item, i) => {
    const key = orders.get(item);
    if (key) {
      slots.push(i);
      keyed.push({ item, at: i, key });
    }
  });
  keyed.sort((a, b) => a.key[0] - b.key[0] || a.key[1] - b.key[1] || a.at - b.at);
  keyed.forEach((k, j) => (items[slots[j]] = k.item));
}
