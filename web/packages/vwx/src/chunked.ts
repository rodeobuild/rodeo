// A list of records in chunks, so an edit that changes a few records copies the chunks it touches and the table of
// chunks (about n / 2048 references), not the whole list. A Chunked is never changed: spliceRuns makes a new one that
// shares every chunk the runs leave alone with the old one, so every version of a drawing's records stays as it was.
//
// Chunk k holds the items [starts[k], starts[k + 1]). Every chunk is frozen, and every chunk but the last has between
// HALF and CHUNK_SIZE items, so the table has at most 2n / CHUNK_SIZE + 1 entries whatever the edits were.
//
// Not wired into the editor yet (edit.ts's list stays a flat array): this is the list the edit path will move to.

import type { Run } from "./splice.ts";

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
    const piece: T[] = [];
    for (let i = a; i < b; i++) piece.push(items[i]!);
    out.push(Object.freeze(piece));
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

export class Chunked<T> implements Iterable<T> {
  /** the number of items */
  readonly length: number;
  /** the chunks, frozen, in order: chunk k holds items [starts[k], starts[k + 1]) */
  private readonly chunks: readonly (readonly T[])[];
  /** where each chunk starts, and the length after the last one */
  private readonly starts: Int32Array;

  private constructor(chunks: readonly (readonly T[])[], length: number) {
    this.chunks = Object.freeze(chunks) as readonly (readonly T[])[];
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

  *[Symbol.iterator](): Iterator<T> {
    for (const c of this.chunks) yield* c;
  }

  /** Items `start` to `end` (as Array.prototype.slice reads them), as a new flat array. */
  slice(start = 0, end = this.length): T[] {
    let a = start < 0 ? Math.max(this.length + start, 0) : Math.min(start, this.length);
    const b = end < 0 ? Math.max(this.length + end, 0) : Math.min(end, this.length);
    const out: T[] = [];
    for (let k = 0; a < b; k++) {
      const cs = this.starts[k]!;
      const ce = this.starts[k + 1]!;
      if (a >= ce) continue;
      const chunk = this.chunks[k]!;
      for (let i = a; i < Math.min(b, ce); i++) out.push(chunk[i - cs]!);
      a = Math.min(b, ce);
    }
    return out;
  }

  /** The whole list as a new flat array. */
  toArray(): T[] {
    const out: T[] = [];
    for (const c of this.chunks) for (const x of c) out.push(x);
    return out;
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
      } else for (const x of c) pending.push(x);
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
      for (const d of r.add) pending.push(d);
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
