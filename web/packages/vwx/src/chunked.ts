// A list of records in chunks, so an edit that changes a few records copies the chunks it touches and the table of
// chunks (about n / 2048 references), not the whole list. A Chunked is never changed: spliceRuns makes a new one that
// shares every chunk the runs leave alone with the old one, so every version of a drawing's records stays as it was.
//
// Chunk k holds the items [starts[k], starts[k + 1]). No chunk is changed once made (a convention, not frozen: freezing
// costs about as much as the copy it protects), and every chunk but the last has between
// HALF and CHUNK_SIZE items, so the table has at most 2n / CHUNK_SIZE + 1 entries whatever the edits were.
//
// Not wired into the editor yet (edit.ts's list stays a flat array): this is the list the edit path will move to.

import type { ListLike, Run } from "./splice.ts";

/** items per chunk, at most */
export const CHUNK_SIZE = 2048;
/** items per chunk, at least, but for the last one */
const HALF = CHUNK_SIZE / 2;

/** Items `from` to `to` of `items`, in chunks of balanced sizes (each between HALF and CHUNK_SIZE, unless it is the only one), added to `out`. */
function packInto<T>(items: readonly T[], from: number, to: number, out: (readonly T[])[]): void {
  const len = to - from;
  if (len <= 0) return;
  const count = Math.ceil(len / CHUNK_SIZE);
  for (let j = 0; j < count; j++) {
    const a = from + Math.floor((len * j) / count);
    const b = from + Math.floor((len * (j + 1)) / count);
    out.push(items.slice(a, b));
  }
}

/** The runs as splice.ts's applyRuns reads them (each start where the runs before it have left the list) turned into runs each start where it is in the list before any applies. */
function fromLeftRuns<T>(runs: readonly Run<T>[]): Run<T>[] {
  let net = 0;
  return runs.map((r) => {
    const out = { start: r.start - net, del: r.del, add: r.add };
    net += r.add.length - r.del;
    return out;
  });
}

export class Chunked<T> implements ListLike<T> {
  /** the number of items */
  readonly length: number;
  /** the chunks, in order, never changed once made: chunk k holds items [starts[k], starts[k + 1]) */
  private readonly chunks: readonly (readonly T[])[];
  /** where each chunk starts, and the length after the last one */
  private readonly starts: Int32Array;

  private constructor(chunks: readonly (readonly T[])[], length: number) {
    this.chunks = chunks;
    this.length = length;
    const starts = new Int32Array(chunks.length + 1);
    let at = 0;
    for (let k = 0; k < chunks.length; k++) {
      starts[k] = at;
      at += chunks[k]!.length;
    }
    starts[chunks.length] = at;
    this.starts = starts;
  }

  /** The list of `items` (copied into chunks). */
  static of<T>(items: readonly T[]): Chunked<T> {
    const chunks: (readonly T[])[] = [];
    packInto(items, 0, items.length, chunks);
    return new Chunked(chunks, items.length);
  }

  /** Item `i`, or undefined past the ends. */
  get(i: number): T | undefined {
    // a list of one chunk is read as its array (an index that is not one reads as undefined there too)
    const one = this.chunks.length === 1 ? this.chunks[0] : null;
    if (one) return one[i];
    if (!Number.isInteger(i) || i < 0 || i >= this.length) return undefined;
    const starts = this.starts;
    // the last chunk that starts at or before i
    let lo = 0;
    let hi = this.chunks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid]! <= i) lo = mid;
      else hi = mid - 1;
    }
    return this.chunks[lo]![i - starts[lo]!];
  }

  /** The items in order (a plain iterator over the chunks: a generator costs a call per item on a list of a million). */
  [Symbol.iterator](): Iterator<T> {
    const chunks = this.chunks;
    let k = 0;
    let j = 0;
    const iter: Iterator<T> = {
      next(): IteratorResult<T> {
        while (k < chunks.length) {
          const c = chunks[k]!;
          if (j < c.length) return { done: false, value: c[j++]! };
          k++;
          j = 0;
        }
        return { done: true, value: undefined };
      },
    };
    return iter;
  }

  /** The first item `pred` is true of, or undefined (as Array.prototype.find, without copying the list). */
  find(pred: (x: T) => unknown): T | undefined {
    for (const c of this.chunks) for (const x of c) if (pred(x)) return x;
    return undefined;
  }

  /** Whether `pred` is true of some item (as Array.prototype.some). */
  some(pred: (x: T) => unknown): boolean {
    for (const c of this.chunks) for (const x of c) if (pred(x)) return true;
    return false;
  }

  /** The items `pred` is true of, in order, as a new flat array (as Array.prototype.filter). */
  filter(pred: (x: T) => unknown): T[] {
    const out: T[] = [];
    for (const c of this.chunks) for (const x of c) if (pred(x)) out.push(x);
    return out;
  }

  /**
   * A reader of the items by index that walks the chunks forward for indexes that only go up (a cursor: no search per
   * item). Any other index is read as get does.
   */
  monotone(): (i: number) => T | undefined {
    const starts = this.starts;
    const chunks = this.chunks;
    const n = this.length;
    let k = 0;
    return (i: number): T | undefined => {
      // the chunk the last read was in, first (a fraction reads as undefined, as an index that is not one does)
      if (i >= starts[k]! && i < starts[k + 1]!) return chunks[k]![i - starts[k]!];
      if (!Number.isInteger(i) || i < 0 || i >= n) return undefined;
      if (i < starts[k]!) return this.get(i);
      while (starts[k + 1]! <= i) k++;
      return chunks[k]![i - starts[k]!];
    };
  }

  /** Items `start` to `end` (as Array.prototype.slice reads them), as a new flat array. */
  slice(start = 0, end = this.length): T[] {
    let a = start < 0 ? Math.max(this.length + start, 0) : Math.min(start, this.length);
    const b = end < 0 ? Math.max(this.length + end, 0) : Math.min(end, this.length);
    if (this.chunks.length === 1) return a < b ? this.chunks[0]!.slice(a, b) : [];
    const out: T[] = [];
    for (let k = 0; a < b; k++) {
      const cs = this.starts[k]!;
      const ce = this.starts[k + 1]!;
      if (a >= ce) continue;
      const chunk = this.chunks[k]!;
      out.push(...chunk.slice(a - cs, Math.min(b, ce) - cs));
      a = Math.min(b, ce);
    }
    return out;
  }

  /** The whole list as a new flat array. */
  toArray(): T[] {
    const out: T[] = [];
    for (const c of this.chunks) out.push(...c);
    return out;
  }

  /** The chunks themselves, in order (not to be changed): a reader that walks the list reads them chunk by chunk, not item by item. */
  chunkArrays(): readonly (readonly T[])[] {
    return this.chunks;
  }

  /** The number of chunks, and how many items each has. */
  chunkSizes(): number[] {
    return this.chunks.map((c) => c.length);
  }

  /** How many chunks this list and `other` hold as the same arrays (the edits between them shared the rest). */
  sharedChunks(other: Chunked<T>): number {
    const theirs = new Set(other.chunks);
    let n = 0;
    for (const c of this.chunks) if (theirs.has(c)) n++;
    return n;
  }

  /**
   * The list with `runs` applied, as a new Chunked that shares the chunks they leave alone. Runs are in order, each `start`
   * where it is in this list before any run applies (as Plan.build and rebuild read them), and not overlapping. Throws a
   * RangeError for runs out of order or past the end.
   */
  spliceRuns(runs: readonly Run<T>[]): Chunked<T> {
    const n = this.length;
    let end = 0;
    for (const r of runs) {
      if (!Number.isInteger(r.start) || !Number.isInteger(r.del) || r.start < end || r.del < 0 || r.start + r.del > n) throw new RangeError("runs out of order or past the list");
      end = r.start + r.del;
    }
    // A list of one chunk's worth (most lists of a small drawing, and the 1,000-move loop on one) is copied once and spliced
    // the way a flat list is, last run first (each start is still where it is when the runs after it are done)
    let total = n;
    for (const r of runs) total += r.add.length - r.del;
    if (n <= CHUNK_SIZE && total <= CHUNK_SIZE) {
      const items: T[] = this.chunks.length === 1 ? this.chunks[0]!.slice() : this.toArray();
      for (let k = runs.length - 1; k >= 0; k--) {
        const r = runs[k]!;
        if (r.del === 1 && r.add.length === 1) items[r.start] = r.add[0]!;
        else items.splice(r.start, r.del, ...r.add);
      }
      return new Chunked(items.length ? [items] : [], total);
    }
    const starts = this.starts;
    const chunks = this.chunks;
    const out: (readonly T[])[] = [];
    // the items put in after the last chunk made: not chunks yet (at most a chunk and what it absorbs, then packed)
    let pending: T[] = [];

    // a whole chunk the new list keeps: kept as it is when the pending items are a chunk's worth or none, else its items join them
    const keep = (c: readonly T[]): void => {
      if (pending.length === 0) out.push(c);
      else if (pending.length >= HALF) {
        packInto(pending, 0, pending.length, out);
        pending = [];
        out.push(c);
      } else for (let q = 0; q < c.length; q++) pending.push(c[q]!);
    };
    // the old items [a, b), in order
    let k = 0;
    const keepRange = (a: number, b: number): void => {
      while (a < b) {
        while (starts[k + 1]! <= a) k++;
        const cs = starts[k]!;
        const ce = starts[k + 1]!;
        const chunk = chunks[k]!;
        const stop = Math.min(b, ce);
        if (a === cs && stop === ce && chunk.length >= HALF) keep(chunk);
        else for (let i = a; i < stop; i++) pending.push(chunk[i - cs]!);
        a = stop;
      }
    };

    let at = 0;
    for (const r of runs) {
      keepRange(at, r.start);
      // an insertion of a chunk's worth or more joins what is pending as a native copy (not an item at a time), after
      // what is pending is packed if it is a chunk's worth already
      const add = r.add;
      if (add.length >= HALF) {
        if (pending.length >= HALF) {
          packInto(pending, 0, pending.length, out);
          pending = [];
        }
        pending = pending.concat(add as T[]);
      } else for (let q = 0; q < add.length; q++) pending.push(add[q]!);
      at = r.start + r.del;
    }
    keepRange(at, n);
    packInto(pending, 0, pending.length, out);
    let length = n;
    for (const r of runs) length += r.add.length - r.del;
    return new Chunked(out, length);
  }

  /**
   * The list with runs applied the way splice.ts's applyRuns reads them (each `start` where the runs before it have left the
   * list, which is how a remote change's runs are written), as a new Chunked sharing what they leave alone.
   */
  applyRuns(runs: readonly Run<T>[]): Chunked<T> {
    return this.spliceRuns(fromLeftRuns(runs));
  }
}

/** A list of items that is a Chunked (the edit path's) or a flat array (a check's or a cold reader's). */
export type ListOf<T> = readonly T[] | Chunked<T>;

/** The item at `i` of `list` (undefined past the end), for either kind of list. */
export function itemAt<T>(list: ListOf<T>, i: number): T | undefined {
  return Array.isArray(list) ? (list as readonly T[])[i] : (list as Chunked<T>).get(i);
}
