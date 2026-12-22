// A Model's records kept in the module too (slice 10b): a mirror in the module's held-drawing table (held_doc.rs, ops 704
// to 706), changed by the same splices as the Model's datas. Nothing is held until a routed call asks for the Model
// (Model.heldMirror), so a drawing holds nothing extra when nothing routed has asked. Each change of the records goes to
// the module in one call (Model.rebuild → HeldMirror.sync): the splices the caller gave, or, when it gave none, the one
// run the records' common prefix and suffix leave changed. Before anything is sent, the runs are checked against the
// mirror's own list and datas. A list made by Plan.build or spliced (edit.ts, noted by noteSpliced) from the very list the
// mirror last followed, by these very runs, has the records outside them by how it was made, so only the runs are looked
// at: an edit's sync costs what it changed, not the drawing's size (0.01 ms against 1 ms on a 147,000-record drawing).
// Any other list (no runs, other runs, made some other way, or from another list) has its records outside the runs
// compared with the mirror's by identity, one walk. Only the runs' records are sent. A mismatch, a mirror the module no
// longer holds (its table dropped it, or the module was renewed), or a drawing past MIRROR_MAX_BYTES makes sync answer
// false, and the Model drops the mirror. The next routed call opens it again from the records.

import { letGoOfScratch, NO_WASM } from "@rodeo.build/format";
import type { ListLike, Splice } from "./splice.ts";
import { Chunked } from "./chunked.ts";
import { runsOf } from "./recordRuns.ts";
import { wasm } from "./wasm.ts";

/** held_doc.rs's operations: close (701), openRecords (704), applySplices (705), digest (706), openRecordsAt (708). */
export const CLOSE = 701;
const OPEN_RECORDS = 704;
const APPLY_SPLICES = 705;
const DIGEST = 706;
const OPEN_RECORDS_AT = 708;
/** model_gather.rs's viewportIds, which builds the Doc first (build) */
const VIEWPORT_IDS = 1106;

/**
 * The most record bytes a mirror holds: 160 MiB. The module keeps its own copy of the records and its memory never shrinks,
 * so a drawing past this stays in TypeScript. A module past wasm.ts's 1 GB is started afresh once it is idle (1.5 s), which
 * loses the copy: its exports then go to the TypeScript until the next open.
 *
 * Measured 2026-12-15 in Node, the module fresh, with omar's Revit records (134 MiB, the .vwx open then a held Save, DXF,
 * PDF and SVG, a Save and 50 edits; RUST-COVERAGE.md, "Held copy memory"). The .vwx open took the module from 48 MB to 543
 * MB in one grow: the container read sizes its stream once, where it had grown it by pushes and the allocator doubled the
 * memory at each grow (1,599 MB). No later step grew the memory, and every answer is the same to the byte with the module
 * off. Padding omar's records with non-drawable ones to 192 MiB (the exports draw the same) keeps every step at 543 MB,
 * 47% under wasm.ts's 1 GB. At 200 MiB the PDF export grows the module to 1,125 MB (the allocator doubles it), past 1 GB,
 * so the copy goes there. The cap is 160 MiB, not 192, to leave about 20% of records below that step: padding draws
 * nothing, and a real drawing's exports may grow sooner. Cal approved raising the cap from 128 MiB on 2026-12-15.
 * Holding a drawing takes about 1.1 to 1.5 times its records, and every step's memory was 543 MB at 192 MiB (the
 * allocator's doubling is the cost of any grow, format's wasm.rs, which vwx does not change).
 */
export const MIRROR_MAX_BYTES = 160 * 1024 * 1024;

/**
 * The most record bytes one edit sends to a mirror. A call reserves four times its input (up to 256 MB, format's wasm.rs), in
 * memory that never goes back, and the records are copied twice on their way in: copying a 70 MB imported house took the
 * module from 179 to 518 MB, and the next copy to 787. Opening again sends one copy, and only if something reads the drawing.
 */
export let SYNC_MAX_BYTES = 16 * 1024 * 1024;

/** For checks: another limit, answering the one before. */
export function setSyncMaxBytes(n: number): number {
  const was = SYNC_MAX_BYTES;
  SYNC_MAX_BYTES = n;
  return was;
}

/** The ids the table tells mirrors apart by (one module per page, so a counter does). */
let nextId = 1;
/** What opening's pieces are gathered in (grown to the largest piece, and kept). */
let pieceBuffer = new Uint8Array(0);

/** `del` records from `start` (where they are before any run applies) replaced by `add` new ones, in order. */
export type Run = Splice;

/**
 * Each list of records noteSpliced was told of: the list it was made from (by its number in `listNumbers`, so a list
 * never holds the one before it, and that one the one before it, back through every edit) and the runs that made it.
 * Weak, so a list goes when nothing else holds it.
 */
const madeFrom = new WeakMap<object, { from: number; runs: readonly Run[] }>();
/** A number for each list a list was noted as made from, or a mirror followed; numbered when first asked for. */
const listNumbers = new WeakMap<object, number>();
let nextListNumber = 1;

function numberOf(list: object): number {
  let n = listNumbers.get(list);
  if (n === undefined) listNumbers.set(list, (n = nextListNumber++));
  return n;
}

/**
 * Notes that `made` is a new list, `from` with `runs` applied (in order, each start where it is before any applies), the
 * records outside the runs `from`'s own in the same order: called by whatever makes it (edit.ts's Plan.build and
 * spliced), as it is made. Neither list may be changed in place afterwards: an edit sets a new list. (The timelapse's
 * replay changes the Model's list in place and then rebuilds with no splices, which sync always checks in full, so the
 * mirror is found in step again before any list is made from that one.)
 */
export function noteSpliced(made: object, from: object, runs: readonly Run[]): void {
  madeFrom.set(canonical(made), { from: numberOf(canonical(from)), runs });
}

/** Flat arrays are read through one Chunked wrapper each (asList), so a list is one object whichever way it is passed. */
const wrappers = new WeakMap<object, object>();
function canonical(list: object): object {
  if (!Array.isArray(list)) return list;
  let w = wrappers.get(list);
  if (!w) wrappers.set(list, (w = Chunked.of(list as readonly Uint8Array[])));
  return w;
}

/** Whether `made` was noted as `from` with exactly `runs` applied. */
function madeBy(made: object, from: object | null, runs: readonly Run[]): boolean {
  const m = madeFrom.get(canonical(made));
  if (!m || !from || m.from !== listNumbers.get(canonical(from))) return false;
  if (m.runs === runs) return true;
  if (m.runs.length !== runs.length) return false;
  for (let k = 0; k < runs.length; k++) {
    const a = m.runs[k];
    const b = runs[k];
    if (a.start !== b.start || a.del !== b.del || a.add !== b.add) return false;
  }
  return true;
}

/** Whether `made` was noted (noteSpliced) as `from` with exactly `runs` applied: a Model's rebuild then trusts where its records are. */
export function splicedFrom(made: object, from: object | null, runs: readonly Run[]): boolean {
  return madeBy(made, from, runs);
}

/** What HeldMirror.open and callOnce send of a list of records: the views to copy into the room, the plan the module cuts it by, the
 *  lengths, how many of them are set (`li`), the bytes, and whether a run was cut by its size fields (`cut`, `cutChunks`). */
interface Packed {
  copies: Uint8Array[];
  plan: number[];
  lengths: Uint32Array;
  li: number;
  size: number;
  cut: boolean;
  cutChunks: number;
}

/** The records packed for the module's room (see HeldMirror.open): `byFields` lets runs be cut by their size fields. */
function packRecords(datas: ListLike<Uint8Array>, byFields: boolean): Packed {
  let cut = false;
  let cutChunks = 0;
  // what goes into the room, in order (views of the records' buffers), and the plan op 708 cuts it by: triples of a
  // record count, their bytes, and 1 for a run of records that lies back to back in one buffer with size fields that
  // are their lengths (recordRuns.ts: the module cuts it by those, and no record's length is read here), else 0 and
  // each record's length. The Ladybug sample's 147,423 records were a set each (5.4 ms) and two reads of each (2.2 more).
  const copies: Uint8Array[] = [];
  const plan: number[] = [];
  const lengths = new Uint32Array(datas.length);
  let li = 0;
  let size = 0;
  for (const chunk of chunksOf(datas)) {
    const runs = byFields ? runsOf(chunk) : null;
    if (runs) {
      // run by run: a run of records in one copy, cut by their size fields; a record alone with its length
      cut = true;
      cutChunks++;
      for (let k = 0; k < runs.length; k++) {
        const a = runs[k]!;
        const b = k + 1 < runs.length ? runs[k + 1]! : chunk.length;
        const first = chunk[a]!;
        if (b - a === 1) {
          copies.push(first);
          lengths[li++] = first.length;
          plan.push(1, first.length, 0);
          size += first.length;
          continue;
        }
        const last = chunk[b - 1]!;
        const bytes = last.byteOffset + last.length - first.byteOffset;
        copies.push(new Uint8Array(first.buffer, first.byteOffset, bytes));
        plan.push(b - a, bytes, 1);
        size += bytes;
      }
      continue;
    }
    // record by record, each run of them that lies back to back in one buffer copied as one
    let bytes = 0;
    let runFirst: Uint8Array | null = null;
    let runBytes = 0;
    let lastEnd = -1;
    for (let j = 0; j < chunk.length; j++) {
      const d = chunk[j]!;
      const n = d.length;
      lengths[li++] = n;
      bytes += n;
      if (runFirst !== null && d.byteOffset === lastEnd && d.buffer === runFirst.buffer) runBytes += n;
      else {
        if (runFirst !== null) copies.push(runBytes === runFirst.length ? runFirst : new Uint8Array(runFirst.buffer, runFirst.byteOffset, runBytes));
        runFirst = d;
        runBytes = n;
      }
      lastEnd = d.byteOffset + n;
    }
    if (runFirst !== null) copies.push(runBytes === runFirst.length ? runFirst : new Uint8Array(runFirst.buffer, runFirst.byteOffset, runBytes));
    plan.push(chunk.length, bytes, 0);
    size += bytes;
  }
  return { copies, plan, lengths, li, size, cut, cutChunks };
}

/**
 * One routed call on a list of records, with no copy kept: the records go into the module's room as HeldMirror.open sends
 * them, and `op` runs with [...head, lengths, at, size, plan, ...args] (held_doc.rs's room inputs, which the module takes
 * over and frees when it answers; pdf_write/gather.rs's export_once_op and layers_page_once_op are the callers). NO_WASM when
 * no module is in use, the records are past MIRROR_MAX_BYTES, the room can't be made, or the module refuses the call (an answer
 * of null is the module's own: nothing drawn). A plan the module refuses is sent again record by record.
 */
export function callOnce(records: ListLike<Uint8Array> | readonly Uint8Array[], op: number, head: readonly unknown[], args: readonly unknown[], byFields = true): unknown {
  if (!wasm.inUse()) return NO_WASM;
  const datas = asList(records);
  const p = packRecords(datas, byFields);
  if (p.size > MIRROR_MAX_BYTES) return NO_WASM;
  const room = wasm.room(p.size);
  if (!room) return NO_WASM;
  const view = room.view;
  let at = 0;
  for (const c of p.copies) {
    view.set(c, at);
    at += c.length;
  }
  // the room is the module's from here, whatever the call answers (as HeldMirror.open); the reader's errors are thrown, as call throws them
  const out = wasm.call(op, [...head, p.li === p.lengths.length ? p.lengths : p.lengths.subarray(0, p.li), room.at, p.size, new Uint32Array(p.plan), ...args]);
  if (out === NO_WASM && p.cut && byFields) return callOnce(records, op, head, args, false);
  return out;
}

export class HeldMirror {
  readonly id: number;
  /** the records as the module holds them: datas as last sent */
  private sent: ListLike<Uint8Array>;
  /** the bytes the module holds */
  private size: number;
  /**
   * The Model's list the module's records were last found to be (sent's records, in order): a list noted as made from it
   * (noteSpliced) is followed by its runs alone. Null when there is none.
   */
  private synced: ListLike<Uint8Array> | null;
  /** the last plain error the module gave, for a check to print; null when there was none */
  lastError: string | null = null;
  /** how many syncs compared every record with the mirror's (the rest looked at the runs alone), for a check to print */
  walks = 0;
  /**
   * Whether the module has built this drawing's tree and Doc (held_doc.rs's DocCache, about 0.1 ms for a small drawing and
   * 2 to 7 ms for the largest public ones) since its records last changed: a read through `read` (any op that reads the
   * Doc) or `build` built it, and no change since has dropped it. False is no harm: a read then builds it.
   */
  built = false;
  /** when it was last read (Date.now()): Model lets go of one nothing has read for a while */
  readAt = Date.now();

  private constructor(id: number, sent: ListLike<Uint8Array>, size: number, synced: ListLike<Uint8Array>) {
    this.id = id;
    this.sent = sent;
    this.size = size;
    this.synced = synced;
  }

  /** chunks opens have sent by their runs (recordRuns.ts); plans the module refused (each then went record by record) */
  static chunksByFields = 0;
  static plansRefused = 0;

  /**
   * Holds `datas` in the module under a new id, now; null when the module isn't in use, can't make room for them or
   * refused them, or the records pass MIRROR_MAX_BYTES. The records are written straight into room the module makes for
   * them (wasm.room), which openRecordsAt (708) takes over as the mirror's arena: one copy of them, the module's memory
   * grown once, to their size. (Until 2026-12-18 they went over as one buffer of them, or in pieces of a quarter and then
   * about 4 MB each: copied into that buffer, into the call's message in the module, and from that into the value the
   * module read, the memory taking 1.1 to 1.5 times their size. The Ladybug sample's 147,423 records, 49 MB, took 27 to
   * 31 ms in Node. `opening` still sends pieces, for idle moments.) The module holds the same records either way.
   */
  static open(records: ListLike<Uint8Array> | readonly Uint8Array[], byFields = true): HeldMirror | null {
    const datas = asList(records);
    const { copies, plan, lengths, li, size, cut, cutChunks } = packRecords(datas, byFields);
    if (size > MIRROR_MAX_BYTES) return null;
    const room = wasm.room(size);
    if (!room) return null;
    const view = room.view;
    let p = 0;
    // (a record alone is set as it is: copying short ones byte by byte measured level up to 64 bytes, slower at 128)
    for (const c of copies) {
      view.set(c, p);
      p += c.length;
    }
    const id = nextId++;
    let out: unknown;
    try {
      // the room is the module's from here, whatever the call answers (a call refused before it reaches the module,
      // which numbers and a Uint32Array never are, would leave it allocated until the instance is renewed)
      out = wasm.call(OPEN_RECORDS_AT, [id, li === lengths.length ? lengths : lengths.subarray(0, li), room.at, size, new Uint32Array(plan)]);
    } catch {
      out = NO_WASM;
    }
    // a plan the module refused (a module from before plans, or a run a size field doesn't cut) goes record by record
    if (out !== datas.length) {
      if (!cut) return null;
      HeldMirror.plansRefused++;
      return HeldMirror.open(records, false);
    }
    HeldMirror.chunksByFields += cutChunks;
    return new HeldMirror(id, datas, size, datas);
  }

  /**
   * Opens a mirror of `datas` a piece at a time, for idle moments (the editor's warm-up after a drawing is shown, so no one
   * call holds the page long): each `step()` sends records of about `stepBytes` (the first piece by openRecords, 704, of
   * about `firstBytes` instead when given, each later one appended by applySplices, 705), and gives undefined while there is more to send, then the mirror, or null
   * when the module refused a piece or the drawing is past MIRROR_MAX_BYTES (what it held of it is let go). `cancel()`
   * lets go of what was sent. Null when the module isn't in use.
   */
  static opening(records: ListLike<Uint8Array> | readonly Uint8Array[], stepBytes: number, firstBytes = stepBytes): { step(): HeldMirror | null | undefined; cancel(): void } | null {
    const datas = asList(records);
    if (!wasm.inUse()) return null;
    let size = 0;
    for (const d of datas) size += d.length;
    if (size > MIRROR_MAX_BYTES) return null;
    const id = nextId++;
    // (the list is never changed: the mirror holds it as it is)
    const list = datas;
    let at = 0;
    let done = false;
    const cancel = (): void => {
      if (done) return;
      done = true;
      if (at > 0) {
        try {
          wasm.call(CLOSE, [id]);
        } catch {
          // best effort, as close
        }
      }
    };
    const step = (): HeldMirror | null | undefined => {
      if (done) return null;
      let end = at;
      let bytes = 0;
      const most = at === 0 ? firstBytes : stepBytes;
      while (end < list.length && (end === at || bytes + list.get(end)!.length <= most)) bytes += list.get(end++)!.length;
      const lengths = new Uint32Array(end - at);
      // one buffer for every piece, kept: a new one each piece (49 MB of them for the largest public sample) brought on a
      // full collection of the page's heap partway (V8 collects for about every 64 MB of buffers made), 40 ms in one step
      if (pieceBuffer.length < bytes) pieceBuffer = new Uint8Array(Math.max(bytes, stepBytes));
      const piece = pieceBuffer.subarray(0, bytes);
      let p = 0;
      for (let i = at; i < end; i++) {
        const d = list.get(i)!;
        lengths[i - at] = d.length;
        piece.set(d, p);
        p += d.length;
      }
      let out: unknown;
      try {
        out = at === 0 ? wasm.call(OPEN_RECORDS, [id, lengths, piece]) : wasm.call(APPLY_SPLICES, [id, Uint32Array.of(at, 0, end - at), lengths, piece]);
      } catch {
        out = NO_WASM;
      }
      at = end;
      // both answer the count of records now held
      if (out !== end) {
        cancel();
        return null;
      }
      if (end < list.length) return undefined;
      done = true;
      // the copy is the last big call for a while (the rest are edits and exports, small to send): the encoding's scratch,
      // which the drawing's read left at up to 64 MB, goes (one call of every record let go of it as a side effect, being
      // past 64 MB itself, so pieces left the page 33 to 68 MB bigger after exports until this, for 64 to 126 MB of records)
      letGoOfScratch();
      return new HeldMirror(id, list, size, datas);
    };
    return { step, cancel };
  }

  /**
   * The module's copy follows `datas`, the Model's records after a change. `runs` are the Model's splices when it has them
   * (in order, each start where it is before any applies); otherwise the one run the common prefix and suffix leave
   * changed. True when the module now holds the records; false when it doesn't, and the caller drops the mirror.
   */
  sync(records: ListLike<Uint8Array> | readonly Uint8Array[], runs?: readonly Run[]): boolean {
    const datas = asList(records);
    const sent = this.sent;
    if (sent === datas) return true;
    const use = runs ?? diffRuns(sent, datas);
    if (use.length === 0) {
      if (!sameRecords(sent, datas)) return false;
      this.synced = datas;
      return true;
    }
    // The runs must fit the mirror's list and datas must be that list with them applied. Nothing changes until the
    // module has taken the change: the records outside the runs are datas's by how datas was made (madeBy), or are
    // compared with it in one walk (no copy), and only the runs' records are sent.
    const n = sent.length;
    let end = 0;
    let net = 0;
    for (const r of use) {
      if (r.start < end || r.del < 0 || r.add < 0 || r.start + r.del > n) return false;
      end = r.start + r.del;
      net += r.add - r.del;
    }
    if (n + net !== datas.length) return false;
    if (!(runs && madeBy(datas, this.synced, runs))) {
      this.walks++;
      let i = 0;
      let j = 0;
      for (const r of use) {
        for (; i < r.start; i++, j++) if (sent.get(i) !== datas.get(j)) return false;
        i = r.start + r.del;
        j += r.add;
      }
      for (; i < n; i++, j++) if (sent.get(i) !== datas.get(j)) return false;
    }
    let removed = 0;
    let added = 0;
    const flat: number[] = [];
    const lengths: number[] = [];
    const addedRecs: Uint8Array[][] = [];
    net = 0;
    for (const r of use) {
      flat.push(r.start, r.del, r.add);
      for (let k = 0; k < r.del; k++) removed += sent.get(r.start + k)!.length;
      const group: Uint8Array[] = [];
      for (let k = 0; k < r.add; k++) {
        const d = datas.get(r.start + net + k)!;
        lengths.push(d.length);
        added += d.length;
        group.push(d);
      }
      addedRecs.push(group);
      net += r.add - r.del;
    }
    const size = this.size - removed + added;
    if (size > MIRROR_MAX_BYTES) return false;
    // past this the copy is let go: opening it again, when something next reads it, holds far less than sending this
    if (added > SYNC_MAX_BYTES) return false;
    const bytes = new Uint8Array(added);
    let at = 0;
    for (const group of addedRecs) {
      for (const d of group) {
        bytes.set(d, at);
        at += d.length;
      }
    }
    let out: unknown;
    try {
      out = wasm.call(APPLY_SPLICES, [this.id, Uint32Array.from(flat), Uint32Array.from(lengths), bytes, true]);
    } catch (e) {
      this.lastError = (e as Error).message;
      return false;
    }
    // [count, kept]: the module keeps its Doc through an edit that swaps records one for one and leaves the Doc's tables
    // be (held_doc.rs's patch_doc), and otherwise lets go of it (kept aside, freed by the next build)
    const [count, kept] = Array.isArray(out) ? (out as number[]) : [out, 0];
    this.built = this.built && kept === 1;
    if (count === NO_WASM || count !== datas.length) return false;
    // the mirror's list is datas itself (immutable, and the same records once the runs above are sent)
    this.sent = datas;
    this.size = size;
    this.synced = datas;
    return true;
  }

  /**
   * Runs `op`, one that reads the held drawing's Doc (its first argument this mirror's id), as wasm.call does; an answer
   * means the Doc is built (`built`).
   */
  read(op: number, input: unknown[], options?: { oneBuffer?: boolean }): unknown {
    this.readAt = Date.now();
    const out = wasm.call(op, input, options);
    if (out !== NO_WASM) this.built = true;
    return out;
  }

  /** Builds the module's tree and Doc of the drawing now (an index-building read of no layers, op 1106); whether it is built. */
  build(): boolean {
    if (this.built) return true;
    try {
      this.read(VIEWPORT_IDS, [this.id, []]);
    } catch (e) {
      this.lastError = (e as Error).message;
    }
    return this.built;
  }

  /** Lets the module drop the mirror (best effort: nothing is said when the module no longer holds it). */
  close(): void {
    try {
      wasm.call(CLOSE, [this.id]);
    } catch (e) {
      this.lastError = (e as Error).message;
    }
  }

  /** The module's digest of the mirror: each record's length and CRC-32 in record order; null when the module gives none. */
  digest(): Uint32Array | null {
    try {
      const out = wasm.call(DIGEST, [this.id]);
      return out === NO_WASM ? null : (out as Uint32Array);
    } catch (e) {
      this.lastError = (e as Error).message;
      return null;
    }
  }
}

/** A list of records read as a ListLike: a flat array is copied into a Chunked (the Model passes its own, which is not copied). */
/** The list's items as arrays to loop over: a Chunked list's chunks, a flat array as one, any other list item by item. */
function chunksOf(list: ListLike<Uint8Array>): readonly (readonly Uint8Array[])[] {
  if (list instanceof Chunked) return list.chunkArrays();
  if (Array.isArray(list)) return [list as readonly Uint8Array[]];
  return [[...list]];
}

function asList(records: ListLike<Uint8Array> | readonly Uint8Array[]): ListLike<Uint8Array> {
  return Array.isArray(records) ? (canonical(records) as ListLike<Uint8Array>) : (records as ListLike<Uint8Array>);
}

/** Whether two lists hold the same buffers in the same order. */
function sameRecords(a: ListLike<Uint8Array>, b: ListLike<Uint8Array>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a.get(i) !== b.get(i)) return false;
  return true;
}

/** The one run the records' common prefix and suffix leave changed; none when they are the same records. */
function diffRuns(a: ListLike<Uint8Array>, b: ListLike<Uint8Array>): Run[] {
  const n = Math.min(a.length, b.length);
  let pre = 0;
  while (pre < n && a.get(pre) === b.get(pre)) pre++;
  if (pre === a.length && pre === b.length) return [];
  let suf = 0;
  while (suf < n - pre && a.get(a.length - 1 - suf) === b.get(b.length - 1 - suf)) suf++;
  return [{ start: pre, del: a.length - pre - suf, add: b.length - pre - suf }];
}

