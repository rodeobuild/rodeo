// Records how each open drawing is made. A sitting is one opening of a drawing: its opening bytes
// (the file as the editor re-serialises it) and every change to its records, from EditSession.onStep
// and from applyRemote (collaboration's changes, which onStep does not report), each with the time
// it was made. The changes are kept in memory for the sitting and written to IndexedDB (store.ts)
// as a history keyed by the opening bytes. A save (dirty goes false) hashes the saved bytes when
// the editor is idle, and records that hash as a saved state of the history; a drawing that opens
// with the bytes of a saved state continues that history from there.

import type { EditSession, SpliceOp } from "@rodeo.build/vwx";
import { store } from "../../app/state.ts";
import { documentBytes } from "../../app/writeOut.ts";
import { historyOp, opBytes, packedOp, replacedBy, sha256Hex, storable, type HistoryOp } from "./history.ts";
import * as db from "./store.ts";

const MB = 1024 * 1024;
/** drawings over this are not recorded at all (their opening bytes would be too much memory) */
export const RECORD_LIMIT = 100 * MB;
/** saved bytes over this get no saved state, so the history is not continued from them */
export const SAVED_STATE_LIMIT = 60 * MB;
const FLUSH_MS = 3000;
/** the changes kept in memory once they are stored: older ones are read back when a timelapse is made */
const KEEP_BYTES = 64 * MB;
/** a sitting that can't be stored is given up past this much of its changes: it would only fill the tab's memory */
const GIVE_UP_BYTES = 512 * MB;
/** a slice of packing big changes (packedOp), between which the editor runs */
const PACK_SLICE_MS = 6;

/**
 * All database work of all sittings runs one item at a time, in the order it was asked for: a
 * drawing closed before the next one opens finishes its writes before the next one's history is
 * matched.
 */
let chain: Promise<void> = Promise.resolve();

function serial(work: () => Promise<void>): Promise<void> {
  chain = chain.then(work).catch((err: unknown) => {
    console.warn("openvwx: timelapse history not stored", err);
  });
  return chain;
}

/** One opening of a drawing, recorded. */
/** Runs `fn` once the editor is idle (after the drawing has shown), or soon after when the browser has no idle time. */
function whenIdle(fn: () => void): void {
  if ("requestIdleCallback" in window) window.requestIdleCallback(fn, { timeout: 2000 });
  else setTimeout(fn, 0);
}

class Sitting {
  readonly started = Date.now();
  /** the changes this sitting made that are in memory, in order: ops[i] is the history's op base + released + i */
  private ops: HistoryOp[] = [];
  /** how many changes before those are only in the stored history */
  private released = 0;
  /** what the changes in memory take, roughly */
  private bytes = 0;
  /** big changes not packed yet, with the records they replaced */
  private unpacked: { op: HistoryOp; was: readonly (readonly Uint8Array[])[] }[] = [];
  private packing: Promise<void> | null = null;
  /**
   * the opening bytes, taken by openingBytes(): before the records first change (the drawing as it was opened), or once
   * the drawing has shown, whichever comes first; null until then
   */
  private start: Promise<Uint8Array | null> | null = null;
  /** the sitting was not recorded after all (its drawing is too big, or could not be written out): nothing is kept */
  private dropped = false;
  /** the stored history, once the opening bytes are matched to it */
  private historyId: string | null = null;
  /** the history's position of ops[0] */
  private base = 0;
  /** ops before this index are stored */
  private stored = 0;
  /**
   * the stored history ends at `stored` for good: a change was too big to write, or a write
   * failed. Nothing more is written (a write that fails once would fail again every few seconds,
   * each try copying everything not yet stored), and no saved state is added past it.
   */
  private storing = true;
  /** the session's dirty flag at the last session event (a save is dirty going false) */
  lastDirty = false;
  private closed = false;
  private readonly unlisten: () => void;
  private readonly restoreApply: () => void;

  constructor(readonly session: EditSession) {
    this.unlisten = session.onStep((op) => this.push(op));
    const apply = session.applyRemote;
    session.applyRemote = (op: SpliceOp): void => {
      apply.call(session, op);
      this.push(op);
    };
    this.restoreApply = () => {
      session.applyRemote = apply;
    };
    // the opening bytes are written out before the records first change: they are the drawing as it was opened
    session.doc.beforeChange(() => void this.openingBytes());
  }

  private push(op: SpliceOp): void {
    if (this.closed) return;
    const kept = historyOp(op, Date.now());
    this.ops.push(kept);
    this.bytes += opBytes(kept);
    const was = replacedBy(op, kept);
    if (was) {
      this.unpacked.push({ op: kept, was });
      this.packing ??= this.pack();
    }
  }

  /** Every change made so far. */
  private get made(): number {
    return this.released + this.ops.length;
  }

  /** Packs the big changes (packedOp) in slices, once the edit that made them has been drawn. */
  private async pack(): Promise<void> {
    await new Promise<void>((resolve) => whenIdle(resolve));
    for (let next = this.unpacked.shift(); next; next = this.unpacked.shift()) {
      const work = packedOp(next.op, next.was);
      let until = performance.now() + PACK_SLICE_MS;
      let step = work.next();
      while (!step.done) {
        if (performance.now() >= until) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
          until = performance.now() + PACK_SLICE_MS;
        }
        step = work.next();
      }
      const at = this.ops.indexOf(next.op);
      if (at < 0) continue;
      this.ops[at] = step.value;
      this.bytes += opBytes(step.value) - opBytes(next.op);
    }
    this.packing = null;
  }

  /** Every change made so far, those let go of read back; null when the stored history no longer has them. */
  async all(): Promise<HistoryOp[] | null> {
    const ops = this.ops.slice();
    if (!this.released) return ops;
    const stored = this.historyId === null ? null : await db.readOps(this.historyId, this.base, this.base + this.released).catch(() => null);
    return stored && [...stored, ...ops];
  }

  /** Lets go of the oldest changes that are stored, past KEEP_BYTES. */
  private release(): void {
    let n = 0;
    while (this.bytes > KEEP_BYTES && this.released + n < this.stored) this.bytes -= opBytes(this.ops[n++]!);
    if (!n) return;
    this.ops = this.ops.slice(n);
    this.released += n;
  }

  /**
   * The opening bytes, taken once: the drawing as it was opened, for a change to the records asks for them first
   * (beforeChange) and they are the records as they are when asked for (documentBytes), written out in the workers when
   * there are many. Matched to a history once written. Null when not recorded: over RECORD_LIMIT, or it can't be written.
   */
  openingBytes(): Promise<Uint8Array | null> {
    if (this.dropped) return Promise.resolve(null);
    if (this.start) return this.start;
    // a drawing with parts still in its file is too big to record: its opening bytes are not read back from there
    const written = this.session.doc.holdsParts() ? Promise.resolve(null) : documentBytes(this.session);
    const start = written
      .then((bytes) => (bytes && bytes.length <= RECORD_LIMIT ? bytes : null))
      .catch(() => null)
      .then((bytes) => {
        if (!bytes) this.drop();
        return bytes;
      });
    this.start = start;
    this.attach(start);
    return start;
  }

  /** Stops recording this sitting: nothing more is kept or stored, and the session is left as it was. */
  private drop(): void {
    this.dropped = true;
    this.closed = true;
    this.ops = [];
    this.unpacked = [];
    this.unlisten();
    this.restoreApply();
    if (current === this) current = null;
    if (sittings.get(this.session) === this) sittings.delete(this.session);
  }

  /** Matches the opening bytes to a history; from then on the ops are stored as they come. */
  private attach(start: Promise<Uint8Array | null>): void {
    const name = store.fileName;
    // in the queue from now on, so that a drawing closed and opened again finds what was stored first
    void serial(async () => {
      const startBytes = await start;
      if (!startBytes) return;
      const hash = await sha256Hex(startBytes);
      const found = await db.openHistory(hash, startBytes, name);
      this.historyId = found.id;
      this.base = found.base;
      await this.store();
    });
  }

  /** Writes the ops not stored yet (call inside the serial queue). */
  private async store(): Promise<void> {
    if (this.packing) await this.packing;
    const id = this.historyId;
    const from = this.stored;
    // ops made while the write runs are stored by the next call
    const to = this.made;
    if (!this.storing && this.bytes > GIVE_UP_BYTES) return this.drop();
    if (id === null || to <= from || !this.storing) return;
    const ops = this.ops.slice(from - this.released);
    if (!storable(ops)) {
      this.storing = false;
      return;
    }
    try {
      await db.writeOps(id, this.base + from, ops);
    } catch (err) {
      this.storing = false;
      throw err;
    }
    this.stored = to;
    this.release();
    await db.evict(id);
  }

  /** Resolves once everything recorded so far is stored. */
  idle(): Promise<void> {
    return serial(() => this.store());
  }

  /** The editor saved. Once it is idle, the saved bytes are hashed, unless a change came after the save. */
  saved(): void {
    const at = this.made;
    whenIdle(() => {
      if (this.closed || this.made !== at || this.session.dirty) return;
      // a drawing with parts still in its file has no saved state (nor opening bytes)
      if (this.session.doc.holdsParts()) return;
      const hashed = documentBytes(this.session).then(
        (bytes) => (bytes.length > SAVED_STATE_LIMIT ? null : sha256Hex(bytes)),
        () => null,
      );
      void hashed.then((hash) => {
        if (hash === null) return;
        void serial(async () => {
          await this.store();
          // only a state every op before it is stored for: the history is replayed up to it
          if (this.historyId !== null && this.stored >= at) await db.addSavedState(this.historyId, { hash, at: this.base + at });
        });
      });
    });
  }

  /** The stored history's record once the ops are stored (null while unknown, or when storage is unavailable). */
  async history(): Promise<db.HistoryMeta | null> {
    await this.idle();
    return this.historyId === null ? null : db.getHistory(this.historyId);
  }

  close(): Promise<void> {
    this.closed = true;
    this.unlisten();
    this.restoreApply();
    return this.idle();
  }
}

let current: Sitting | null = null;

/** The changes made to the open drawing since it was opened, and its opening bytes (null: not recorded). */
export async function sessionRecording(): Promise<{ readonly start: Uint8Array; readonly ops: readonly HistoryOp[]; readonly created: number } | null> {
  const s = current;
  const start = await s?.openingBytes();
  const ops = start ? await s?.all() : null;
  return s && start && ops ? { start, ops, created: s.started } : null;
}

/**
 * The open drawing's saved history: its changes up to the last state it was saved at, from the
 * first opening that was recorded. Null when the drawing has not been saved since recording began.
 */
export async function savedRecording(): Promise<{ readonly start: Uint8Array; readonly ops: HistoryOp[]; readonly created: number } | null> {
  const meta = await current?.history();
  if (!meta || meta.ends.length === 0) return null;
  const upTo = meta.ends[meta.ends.length - 1].at;
  const stored = await db.readHistory(meta.id, upTo);
  return stored ? { start: stored.start, ops: stored.ops, created: stored.meta.created } : null;
}

/** Whether the open drawing has a saved state in its stored history. */
export async function hasSavedState(): Promise<boolean> {
  const meta = await current?.history();
  return !!meta && meta.ends.length > 0;
}

/** each open drawing's sitting, by its edit session, kept while another drawing is in front (document tabs) */
const sittings = new WeakMap<EditSession, Sitting>();

/**
 * Records the drawing in front, `session` (null: none open). The drawing left stays open in its
 * tab, so its sitting is stored and kept: it carries on when that drawing is back in front.
 */
export function attach(session: EditSession | null): void {
  const previous = current;
  current = null;
  if (previous) void previous.idle();
  if (!session) return;
  const kept = sittings.get(session);
  if (kept) {
    current = kept;
    return;
  }
  if (store.fileSize > RECORD_LIMIT) return;
  const s = new Sitting(session);
  s.lastDirty = session.dirty;
  sittings.set(session, s);
  current = s;
  // the opening bytes are written out once the drawing has shown (or before its first change, whichever comes first)
  whenIdle(() => void s.openingBytes());
}

// File > Save: the editor emits "session" after markSaved(), so dirty going false is a save
store.on("session", () => {
  const s = current;
  if (!s || store.session !== s.session) return;
  const dirty = s.session.dirty;
  if (s.lastDirty && !dirty) s.saved();
  s.lastDirty = dirty;
});

// the stored history catches up every few seconds, and when the page is left
setInterval(() => {
  void current?.idle();
}, FLUSH_MS);
window.addEventListener("pagehide", () => {
  void current?.idle();
});
