// What an edit session's undo and redo steps keep of the records they changed. A step is made with every record from its first
// change to its last, before and after (one edit of two layers of a big import: a million references each way), and its new
// records. In a quiet moment it is cut down to the runs that changed, the same record arrays; and past KEEP_BYTES of them,
// counted from the newest step, a big record that kept its length is kept as the difference between its two sides
// (recordDelta.ts). `openStep` gives a step both its lists back from the drawing's records as they stand, which is where undo and
// redo always find it: on the side it is being left from. A step's records are then the same bytes; those kept as a
// difference are new arrays.

import type { Chunked } from "./chunked.ts";
import { DELTA_FROM, sharedDelta, withDelta } from "./recordDelta.ts";
import { sharedRuns } from "./spliceTs.ts";

/** A record's difference, in the same place of a run's `del` and `add`. */
class Delta {
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }
}

type Kept = Uint8Array | Delta;

/** One run of a step: `del` at `at` records past its start before the change, replaced by `add` at `to` past it after. */
interface KeptRun {
  readonly at: number;
  readonly to: number;
  readonly del: Kept[];
  readonly add: Kept[];
}

/** The records of a step, whole or cut down (never both). */
export interface StepRecords {
  start: number;
  /** how many records it took out, and put in */
  del: number;
  ins: number;
  whole: { removed: Uint8Array[]; added: Uint8Array[] } | null;
  runs: KeptRun[] | null;
  /** the bytes its runs keep, once cut down */
  bytes: number;
  /** its big records are kept as differences where that saves */
  packed: boolean;
}

/** The newest steps, and always the last, keep their records as they are up to this many bytes in all: their undo brings back the very same arrays. */
export const KEEP_BYTES = 64 * 1024 * 1024;

export function stepRecords(start: number, removed: Uint8Array[], added: Uint8Array[]): StepRecords {
  return { start, del: removed.length, ins: added.length, whole: { removed, added }, runs: null, bytes: 0, packed: false };
}

/** Cuts a step down to its runs. */
function cutDown(s: StepRecords): void {
  const { removed, added } = s.whole!;
  // (null: every record changed)
  const found = sharedRuns(0, removed, added) ?? [{ start: 0, del: removed.length, add: added }];
  let shift = 0;
  let bytes = 0;
  s.runs = found.map((r) => {
    const at = r.start - shift;
    shift += r.add.length - r.del;
    const del = removed.slice(at, at + r.del);
    for (const d of del) bytes += d.length;
    return { at, to: r.start, del, add: [...r.add] };
  });
  s.bytes = bytes;
  s.whole = null;
}

/** Both lists of `s`, from `list`, the drawing's records with the step in (`after`) or taken back. The step holds them whole again. */
export function openStep(s: StepRecords, list: Chunked<Uint8Array>, after: boolean): { removed: Uint8Array[]; added: Uint8Array[] } {
  if (s.whole) return s.whole;
  const here = list.slice(s.start, s.start + (after ? s.ins : s.del));
  const there: Uint8Array[] = [];
  let from = 0;
  for (const r of s.runs!) {
    const at = after ? r.to : r.at;
    while (from < at) there.push(here[from++]!);
    const other = after ? r.del : r.add;
    for (let k = 0; k < other.length; k++) {
      const d = other[k]!;
      there.push(d instanceof Delta ? withDelta(here[at + k]!, d.bytes) : d);
    }
    from = at + (after ? r.add : r.del).length;
  }
  while (from < here.length) there.push(here[from++]!);
  s.whole = after ? { removed: there, added: here } : { removed: here, added: there };
  s.runs = null;
  s.bytes = 0;
  s.packed = false;
  return s.whole;
}

/** Packs `s`'s big records until `late()`; whether it is done. */
function pack(s: StepRecords, late: () => boolean): boolean {
  let bytes = 0;
  for (const r of s.runs!) {
    for (let k = 0; k < r.del.length; k++) {
      const a = r.del[k]!;
      if (a instanceof Delta) {
        bytes += a.bytes.length;
        continue;
      }
      const b = r.add[k];
      if (b instanceof Uint8Array && a.length === b.length && a.length >= DELTA_FROM) {
        if (late()) return false;
        const d = sharedDelta(a, b);
        if (d) {
          r.del[k] = r.add[k] = new Delta(d);
          bytes += d.length;
          continue;
        }
      }
      bytes += a.length;
    }
  }
  s.bytes = bytes;
  s.packed = true;
  return true;
}

/**
 * One slice of tidying the steps (undo's and redo's, each newest last): cut down to their runs, then packed past KEEP_BYTES.
 * Stops once `late()`. `keep`: KEEP_BYTES, or less in a check. Whether there is nothing left to do.
 */
export function tidySteps(stacks: readonly (readonly StepRecords[])[], late: () => boolean, keep = KEEP_BYTES): boolean {
  let kept = 0;
  for (const steps of stacks) {
    for (let i = steps.length - 1; i >= 0; i--) {
      const s = steps[i]!;
      if (s.whole) {
        if (late()) return false;
        cutDown(s);
      }
      kept += s.bytes;
      // the newest is left as it is whatever its size: it is the one most often taken back
      if (kept <= keep || s.packed || i === steps.length - 1) continue;
      if (!pack(s, late)) return false;
    }
  }
  return true;
}

/** The undo steps together keep at most this much once tidied: a drawing that needs more loses its oldest, where it would have lost the tab. */
export const MOST_BYTES = 1024 * 1024 * 1024;

/** How many of the oldest of `steps` (tidied, newest last) to let go of to keep `most` bytes; never the last. */
export function stepsOver(steps: readonly StepRecords[], most = MOST_BYTES): number {
  let kept = 0;
  for (let i = steps.length - 1; i >= 0; i--) {
    kept += steps[i]!.bytes;
    if (kept > most && i < steps.length - 1) return i + 1;
  }
  return 0;
}
