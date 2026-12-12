// A Model's records kept in the module too (slice 10b): a mirror in the module's held-drawing table (held_doc.rs, ops 704
// to 706), changed by the same splices as the Model's datas. Nothing is held until a routed call asks for the Model
// (Model.heldMirror), so a drawing holds nothing extra when nothing routed has asked. Each change of the records goes to
// the module in one call (Model.rebuild → HeldMirror.sync): the splices the caller gave, or, when it gave none, the one
// run the records' common prefix and suffix leave changed. Before anything is sent, the change is made on the mirror's own
// list from datas and compared with datas record by record; a mismatch, a mirror the module no longer holds (its table
// dropped it, or the module was renewed), or a drawing past MIRROR_MAX_BYTES makes sync answer false, and the Model drops
// the mirror. The next routed call opens it again from the records.

import { NO_WASM } from "@rodeo.build/format";
import type { Splice } from "./splice.ts";
import { wasm } from "./wasm.ts";

/** held_doc.rs's operations: close (701), openRecords (704), applySplices (705), digest (706). */
export const CLOSE = 701;
const OPEN_RECORDS = 704;
const APPLY_SPLICES = 705;
const DIGEST = 706;

/**
 * The most record bytes a mirror holds. The module keeps its own copy of the records and its memory never shrinks, so a
 * drawing past this stays in TypeScript. 128 MB: half the 256 MB the format crate reserves for one call, and far past the
 * largest public vwx sample (vwxHeldModelWasm.check.ts prints its size).
 */
export const MIRROR_MAX_BYTES = 128 * 1024 * 1024;

/** The ids the table tells mirrors apart by (one module per page, so a counter does). */
let nextId = 1;

/** `del` records from `start` (where they are before any run applies) replaced by `add` new ones, in order. */
export type Run = Splice;

export class HeldMirror {
  readonly id: number;
  /** the records as the module holds them: datas as last sent */
  private sent: Uint8Array[];
  /** the bytes the module holds */
  private size: number;
  /** the last plain error the module gave, for a check to print; null when there was none */
  lastError: string | null = null;

  private constructor(id: number, sent: Uint8Array[], size: number) {
    this.id = id;
    this.sent = sent;
    this.size = size;
  }

  /** Holds `datas` in the module under a new id; null when the module isn't in use, or the records pass MIRROR_MAX_BYTES. */
  static open(datas: readonly Uint8Array[]): HeldMirror | null {
    if (!wasm.inUse()) return null;
    let size = 0;
    for (const d of datas) size += d.length;
    if (size > MIRROR_MAX_BYTES) return null;
    const id = nextId++;
    const lengths = new Uint32Array(datas.length);
    const bytes = new Uint8Array(size);
    let at = 0;
    for (let i = 0; i < datas.length; i++) {
      lengths[i] = datas[i].length;
      bytes.set(datas[i], at);
      at += datas[i].length;
    }
    let out: unknown;
    try {
      out = wasm.call(OPEN_RECORDS, [id, lengths, bytes]);
    } catch {
      return null;
    }
    if (out === NO_WASM) return null;
    return new HeldMirror(id, datas.slice(), size);
  }

  /**
   * The module's copy follows `datas`, the Model's records after a change. `runs` are the Model's splices when it has them
   * (in order, each start where it is before any applies); otherwise the one run the common prefix and suffix leave
   * changed. True when the module now holds the records; false when it doesn't, and the caller drops the mirror.
   */
  sync(datas: readonly Uint8Array[], runs?: readonly Run[]): boolean {
    const sent = this.sent;
    if (sent === datas) return true;
    const use = runs ?? diffRuns(sent, datas);
    if (use.length === 0) {
      if (!sameRecords(sent, datas)) return false;
      this.sent = datas.slice();
      return true;
    }
    // the change is worked out on the mirror's own list and compared with datas before anything is sent
    const next = applyRuns(sent, datas, use);
    if (next === null || !sameRecords(next, datas)) return false;
    let removed = 0;
    let added = 0;
    const flat: number[] = [];
    const lengths: number[] = [];
    for (const r of use) {
      flat.push(r.start, r.del, r.add);
      for (let k = 0; k < r.del; k++) removed += sent[r.start + k].length;
    }
    let net = 0;
    for (const r of use) {
      for (let k = 0; k < r.add; k++) {
        const d = datas[r.start + net + k];
        lengths.push(d.length);
        added += d.length;
      }
      net += r.add - r.del;
    }
    const size = this.size - removed + added;
    if (size > MIRROR_MAX_BYTES) return false;
    const bytes = new Uint8Array(added);
    let at = 0;
    net = 0;
    for (const r of use) {
      for (let k = 0; k < r.add; k++) {
        const d = datas[r.start + net + k];
        bytes.set(d, at);
        at += d.length;
      }
      net += r.add - r.del;
    }
    let count: unknown;
    try {
      count = wasm.call(APPLY_SPLICES, [this.id, Uint32Array.from(flat), Uint32Array.from(lengths), bytes]);
    } catch (e) {
      this.lastError = (e as Error).message;
      return false;
    }
    if (count === NO_WASM || count !== datas.length) return false;
    this.sent = next;
    this.size = size;
    return true;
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

/** Whether two lists hold the same buffers in the same order. */
function sameRecords(a: readonly Uint8Array[], b: readonly Uint8Array[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** The one run the records' common prefix and suffix leave changed; none when they are the same records. */
function diffRuns(a: readonly Uint8Array[], b: readonly Uint8Array[]): Run[] {
  const n = Math.min(a.length, b.length);
  let pre = 0;
  while (pre < n && a[pre] === b[pre]) pre++;
  if (pre === a.length && pre === b.length) return [];
  let suf = 0;
  while (suf < n - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  return [{ start: pre, del: a.length - pre - suf, add: b.length - pre - suf }];
}

/**
 * `recs` with `runs` applied, the added records taken from `datas` (run by run, each start where it is before any run
 * applies); null when the runs don't fit `recs` or `datas` doesn't have the records they add.
 */
function applyRuns(recs: readonly Uint8Array[], datas: readonly Uint8Array[], runs: readonly Run[]): Uint8Array[] | null {
  const n = recs.length;
  let end = 0;
  let net = 0;
  const starts: number[] = [];
  for (const r of runs) {
    if (r.start < end || r.del < 0 || r.add < 0 || r.start + r.del > n) return null;
    end = r.start + r.del;
    starts.push(net);
    net += r.add - r.del;
  }
  if (n + net !== datas.length) return null;
  // from the last run back, so each start is where it is before any run applies (a spread of a long run would be too
  // many arguments for a call, so the records are pushed one by one)
  const out = recs.slice();
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i];
    const tail = out.slice(r.start + r.del);
    out.length = r.start;
    for (let k = 0; k < r.add; k++) out.push(datas[r.start + starts[i] + k]);
    for (const d of tail) out.push(d);
  }
  return out;
}
