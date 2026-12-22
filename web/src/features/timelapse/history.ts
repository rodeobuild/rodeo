// A drawing's history for timelapses: the changes it went through, as the core reports them
// (SpliceOp), each with the time it was made. Pure data and functions, shared by the recorder,
// the replay and check.ts.

import type { ChangeEvent, ChangeKind, SpliceOp } from "@rodeo.build/vwx";
import { DELTA_FROM, sharedDelta, withDelta } from "@rodeo.build/vwx/recordDelta";
import { sharedRuns } from "@rodeo.build/vwx/splice";

/** Records [start, start + del) of a record list replaced by `add`. */
export interface HistoryRun {
  readonly start: number;
  readonly del: number;
  /** immutable record bytes, shared with the document: never copied while recording */
  readonly add: readonly Uint8Array[];
  /**
   * the places in `add` that hold a difference (recordDelta.ts), not a record: the k-th is made from the k-th record the run
   * takes out. A nudge of an imported home rewrites 75 MB of vertex lists, of which 4 to 43% changes.
   */
  readonly diff?: readonly number[];
}

/** One change to a drawing's record list: records [start, start + del) are replaced by `add`, then each of `more` in turn. */
export interface HistoryOp extends HistoryRun {
  /** when it was made, ms since the epoch */
  readonly t: number;
  readonly kind: ChangeKind;
  readonly ids: readonly string[];
  /** header bytes the change set too (document settings such as units) */
  readonly header?: { readonly at: number; readonly bytes: Uint8Array };
  /**
   * the change's further runs, each at the positions the runs before it left. The core reports a
   * change as one splice from its first changed record to its last, so a class added near the top
   * of the file and an object at its end span the whole drawing; the history keeps only the runs
   * that changed.
   */
  readonly more?: readonly HistoryRun[];
}

/** splices spanning at least this many records are cut down to the runs that changed */
const RUNS_FROM = 1024;

export function historyOp(op: SpliceOp, t: number): HistoryOp {
  const header = op.header && { at: op.header.at, bytes: op.header.bytes };
  const runs = op.removed && op.del + op.add.length >= RUNS_FROM ? sharedRuns(op.start, op.removed, op.add) : null;
  if (!runs?.length) return { t, start: op.start, del: op.del, add: op.add, kind: op.kind, ids: op.ids, header };
  const [first, ...more] = runs;
  return { t, ...first, kind: op.kind, ids: op.ids, header, ...(more.length ? { more } : {}) };
}

/** The records each run of `kept` (historyOp's of `op`) takes out, when one of them is big enough to keep as a difference; else null. */
export function replacedBy(op: SpliceOp, kept: HistoryOp): readonly (readonly Uint8Array[])[] | null {
  const { removed } = op;
  if (!removed) return null;
  let shift = 0;
  let big = false;
  const out = runsOf(kept).map((r) => {
    const at = r.start - op.start - shift;
    shift += r.add.length - r.del;
    const was = removed.slice(at, at + r.del);
    big ||= was.some((d, k) => d.length >= DELTA_FROM && d.length === r.add[k]?.length);
    return was;
  });
  return big ? out : null;
}

/** `op` with its big records kept as differences from those they replace (replacedBy), a record at a time; `next()` until it is made. */
export function* packedOp(op: HistoryOp, was: readonly (readonly Uint8Array[])[]): Generator<void, HistoryOp> {
  const runs: HistoryRun[] = [];
  for (const [n, r] of runsOf(op).entries()) {
    const add = [...r.add];
    const diff: number[] = [];
    for (let k = 0; k < add.length && k < was[n]!.length; k++) {
      if (add[k]!.length < DELTA_FROM) continue;
      const d = sharedDelta(was[n]![k]!, add[k]!);
      if (d) {
        add[k] = d;
        diff.push(k);
      }
      yield;
    }
    runs.push({ start: r.start, del: r.del, add, ...(diff.length ? { diff } : {}) });
  }
  const [first, ...more] = runs;
  return { t: op.t, kind: op.kind, ids: op.ids, header: op.header, ...first!, ...(more.length ? { more } : {}) };
}

/** Each of the op's runs, in the order they apply. */
export function runsOf(op: HistoryOp): readonly HistoryRun[] {
  return op.more ? [op, ...op.more] : [op];
}

/** Applies the op to a record list in place. No spread: a run can span most of a drawing. */
export function applyOp(list: Uint8Array[], op: HistoryOp): void {
  for (const r of runsOf(op)) {
    let add = r.add;
    if (r.diff) {
      const made = [...add];
      for (const k of r.diff) made[k] = withDelta(list[r.start + k]!, made[k]!);
      add = made;
    }
    if (add.length < 4096) {
      list.splice(r.start, r.del, ...add);
      continue;
    }
    const tail = list.slice(r.start + r.del);
    list.length = r.start;
    for (const d of add) list.push(d);
    for (const d of tail) list.push(d);
  }
}

/**
 * What ops[from, to) changed, for the scene's caches: the objects they named, or everything when an
 * op did not name its objects (or was not about objects). Null when there is nothing in between.
 */
export function changesOf(ops: readonly HistoryOp[], from: number, to: number): ChangeEvent | null {
  if (to <= from) return null;
  const ids = new Set<string>();
  for (let i = from; i < to; i++) {
    const op = ops[i];
    if (op.kind !== "objects" || op.ids.length === 0) return { kind: "all", ids: [] };
    for (const id of op.ids) ids.add(id);
  }
  return { kind: "objects", ids: [...ids] };
}

/** Storage an op takes, roughly: its record bytes and a fixed overhead. */
export function opBytes(op: HistoryOp): number {
  let n = 64 + (op.header?.bytes.length ?? 0);
  for (const r of runsOf(op)) for (const a of r.add) n += a.length;
  return n;
}

/**
 * One write to the stored history holds at most this many bytes and this many records. A write is
 * copied on the main thread, so a change that is a whole model at once (a big import, hundreds of
 * thousands of records) would freeze the editor for the copy, and may be more than the database
 * takes at all. Such a sitting is still recorded in memory, for a timelapse of this sitting.
 */
export const WRITE_BYTES = 32 * 1024 * 1024;
export const WRITE_RECORDS = 50_000;

/** Whether ops are small enough to be written to the stored history in one go. */
export function storable(ops: readonly HistoryOp[]): boolean {
  let bytes = 0;
  let records = 0;
  for (const op of ops) {
    for (const r of runsOf(op)) {
      records += r.add.length;
      if (records > WRITE_RECORDS) return false;
      for (const a of r.add) bytes += a.length;
      if (bytes > WRITE_BYTES) return false;
    }
  }
  return true;
}

/**
 * The position (0 to `last`) that frame `frame` of `frames` shows: spread evenly, so the first
 * frame is at 0 and the last at `last`. With `last` steps and fewer frames than steps, every step
 * is shown in at least one frame when the steps are fewer than the frames.
 */
export function positionOf(frame: number, frames: number, last: number): number {
  if (last <= 0) return 0;
  if (frames <= 1) return last;
  return Math.round((Math.min(frame, frames - 1) * last) / (frames - 1));
}

/** SHA-256 of bytes as lowercase hex. */
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  let hex = "";
  for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
  return hex;
}
