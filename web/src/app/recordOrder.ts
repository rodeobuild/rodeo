// The record formats a record dialog offers, with the ones that have something to act on first: a
// dialog opens on the first of them, so Export Database, Attach, Merge, Split and Create Report don't
// start on an empty record. Each keeps the drawing's own order within the two halves.

import type { VwxDocument } from "@rodeo.build/vwx";

/**
 * `list` with the records `count` gives a number above 0 for first, then the ones not named NNA_ (the
 * drawing's own hidden records, which a person has no use for), each half in the drawing's order.
 */
export function withObjectsFirst<T>(list: readonly T[], count: (item: T) => number, name: (item: T) => string): T[] {
  const rank = (item: T): number => (count(item) > 0 ? 2 : 0) + (name(item).startsWith("NNA_") ? 0 : 1);
  return list
    .map((item, i) => ({ item, i, r: rank(item) }))
    .sort((a, b) => b.r - a.r || a.i - b.i)
    .map((c) => c.item);
}

/** How many of the drawing's objects (on its layers) hold a record of `format`. */
export function objectsWithRecord(doc: VwxDocument, format: number): number {
  let n = 0;
  for (const layer of doc.layers()) {
    for (const o of doc.objects(layer.id)) if (doc.records(o.id).some((r) => r.format === format)) n++;
  }
  return n;
}
