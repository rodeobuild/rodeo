// Splices on the record list, and how two made at the same time combine: the TypeScript.
//
// A document is a list of records and every change replaces spans of it: one
// or more runs, each at the positions the runs before it left and after them
// (EditSession steps, cut to the records they changed). Collaborators' changes
// are put in one order by the server; a change made against an older list is
// rewritten to apply after the ones ordered before it. Changes that touch the
// same records cannot be combined: the later one is refused (its author's
// editor turns it back).
//
// Pure and dependency-free: the collaboration server imports this file as is (server/Dockerfile copies it alone).
// splice.ts routes the arithmetic to the Rust port and falls back to these bodies.

/** `del` records from `start` replaced by `add` new ones. */
export interface Splice {
  readonly start: number;
  readonly del: number;
  readonly add: number;
}

/** Where two lists differ: the same items before `s`, and after `eb` in the first and `ea` in the second (as many). */
export interface Span {
  readonly s: number;
  readonly eb: number;
  readonly ea: number;
}

/** A list read by index, length and iteration (a Chunked, chunked.ts, is one): what the edit path reads its lists through. */
export interface ListLike<T> extends Iterable<T> {
  readonly length: number;
  get(i: number): T | undefined;
}

/**
 * Where `before` and `after` differ: their longest common start, then the longest common end of the rest, so the items
 * [s, eb) of `before` became [s, ea) of `after`. `within`, when known, is a Span they can differ in (the same items
 * outside it): only from its edges is looked, and the answer is the same.
 */
export function changedSpan<T>(before: ListLike<T> | readonly T[], after: ListLike<T> | readonly T[], within?: Span | null): Span {
  // a flat array is read as a list too (the check files and the object index's records still are flat)
  const get = (l: ListLike<T> | readonly T[], i: number): T | undefined => (Array.isArray(l) ? (l as readonly T[])[i] : (l as ListLike<T>).get(i));
  const n = Math.min(before.length, after.length);
  let s = within ? Math.min(within.s, n) : 0;
  while (s < n && get(before, s) === get(after, s)) s++;
  let eb = before.length;
  let ea = after.length;
  if (within) {
    // the ends from `within`'s on are the same; looking from the ends stops at `s`
    const same = before.length - within.eb;
    if (same >= n - s) {
      eb -= n - s;
      ea -= n - s;
      return { s, eb, ea };
    }
    eb = within.eb;
    ea = within.ea;
  }
  while (eb > s && ea > s && get(before, eb - 1) === get(after, ea - 1)) {
    eb--;
    ea--;
  }
  return { s, eb, ea };
}

/** The Span `runs` (in order, each where it starts before any applies) change in a list of `n` items. */
export function spanOfRunsTs(runs: readonly Splice[], n: number): Span {
  if (!runs.length) return { s: n, eb: n, ea: n };
  let net = 0;
  for (const r of runs) net += r.add - r.del;
  const last = runs[runs.length - 1];
  const eb = last.start + last.del;
  return { s: runs[0].start, eb, ea: eb + net };
}

/** A Span for two changes one after the other: `a` from a first list to a second, `b` from the second to a third. */
export function joinSpansTs(a: Span, b: Span): Span {
  if (a.s >= a.eb && a.s >= a.ea) return b;
  if (b.s >= b.eb && b.s >= b.ea) return a;
  // past `end` in the second list, the first is moved along by a's difference and the third by b's
  const end = Math.max(a.ea, b.eb);
  return { s: Math.min(a.s, b.s), eb: end - a.ea + a.eb, ea: end - b.eb + b.ea };
}

/** `del` records from `start` replaced by the records `add`. */
export interface Run<T> {
  readonly start: number;
  readonly del: number;
  readonly add: readonly T[];
}

/**
 * Whether `prior` goes before `op` (moving it by its records' difference), both made against the
 * same list; null when they touch the same records. Two insertions at one index go in priority
 * order: `opFirst` puts `op`'s records before `prior`'s.
 */
function priorFirst(op: Splice, prior: Splice, opFirst: boolean): boolean | null {
  const oEnd = op.start + op.del;
  const pEnd = prior.start + prior.del;
  // overlapping spans, or an insertion strictly inside the other's span
  if (Math.max(op.start, prior.start) < Math.min(oEnd, pEnd)) return null;
  if (op.del === 0 && prior.start < op.start && op.start < pEnd) return null;
  if (prior.del === 0 && op.start < prior.start && prior.start < oEnd) return null;
  if (op.start === prior.start) {
    if (op.del === 0 && prior.del === 0) return !opFirst;
    // a pure insertion at the start of a span goes before it
    return prior.del === 0;
  }
  return prior.start < op.start;
}

/**
 * Rewrites `op` so it applies after `prior`, both having been made against the
 * same list, or null when they touch the same records. Two insertions at one
 * index go in priority order: `opFirst` puts `op`'s records before `prior`'s.
 */
export function transformSpliceTs(op: Splice, prior: Splice, opFirst: boolean): Splice | null {
  const first = priorFirst(op, prior, opFirst);
  if (first === null) return null;
  return first ? { ...op, start: op.start + prior.add - prior.del } : op;
}

/**
 * Whether runs are in order: each starts at or after the records the one before it put in. A
 * change's runs always are; the server refuses others.
 */
export function inOrderTs(runs: readonly Splice[]): boolean {
  for (let i = 1; i < runs.length; i++) if (runs[i].start < runs[i - 1].start + runs[i - 1].add) return false;
  return true;
}

/** In-order runs with each start where it is in the list before any of them applies. */
export function basedTs(runs: readonly Splice[]): Splice[] {
  let net = 0;
  return runs.map((r) => {
    const b = { start: r.start - net, del: r.del, add: r.add };
    net += r.add - r.del;
    return b;
  });
}

/** In-order runs given with each start where it is in the list before any of them applies, at the positions the runs before each leave. */
export function sequencedTs(runs: readonly Splice[]): Splice[] {
  let net = 0;
  return runs.map((r) => {
    const s = { start: r.start + net, del: r.del, add: r.add };
    net += r.add - r.del;
    return s;
  });
}

/** Two in-order changes of the same list that touch different records, as one change in order. */
export function joinRunsTs(a: readonly Splice[], b: readonly Splice[]): Splice[] {
  // at one place, an insertion goes before what is taken out there
  return sequencedTs([...basedTs(a), ...basedTs(b)].sort((x, y) => x.start - y.start || x.del - y.del));
}

/**
 * Rewrites the in-order runs of `op` so they apply after those of `prior`, both made against the
 * same list, or null when a run of one touches the records of a run of the other. With one run
 * each it is transformSplice.
 */
export function transformRunsTs(op: readonly Splice[], prior: readonly Splice[], opFirst: boolean): Splice[] | null {
  const o = basedTs(op);
  const p = basedTs(prior);
  const out: Splice[] = [];
  // the prior runs before the current one of op (a prefix, as both are in order) and what they add
  let k = 0;
  let shift = 0;
  let net = 0;
  for (const x of o) {
    // a prior run after x leaves every later one after it too, untouched
    for (; k < p.length; k++) {
      const first = priorFirst(x, p[k], opFirst);
      if (first === null) return null;
      if (!first) break;
      shift += p[k].add - p[k].del;
    }
    out.push({ start: x.start + shift + net, del: x.del, add: x.add });
    net += x.add - x.del;
  }
  return out;
}

/** The runs that turn a list after `runs` back into the list before them: each run's records replaced by what it removed (`removed[i]` for run i). */
export function invertRuns<T>(runs: readonly Run<T>[], removed: readonly (readonly T[])[]): Run<T>[] {
  let net = 0;
  return runs.map((r, i) => {
    const back = { start: r.start - net, del: r.add.length, add: removed[i] };
    net += r.add.length - r.del;
    return back;
  });
}

/** The list with in-order runs applied, as a new array: one pass and no spread, as a run can span most of a drawing. */
export function applyRuns<T>(list: readonly T[], runs: readonly Run<T>[]): T[] {
  const out: T[] = [];
  let at = 0;
  let net = 0;
  for (const r of runs) {
    const start = r.start - net;
    for (; at < start; at++) out.push(list[at]);
    for (const d of r.add) out.push(d);
    at = start + r.del;
    net += r.add.length - r.del;
  }
  for (; at < list.length; at++) out.push(list[at]);
  return out;
}

/**
 * The runs that turn `removed` (records from `start` on) into `added`, matching records by identity
 * (the editor keeps an unchanged record's bytes): in order, each run's start where it applies once
 * the runs before it are in. Null when they would hold no fewer records than the one splice.
 */
export function changedRuns<T>(start: number, removed: readonly T[], added: readonly T[]): Run<T>[] | null {
  /** where each added record is, built only when the two don't line up again nearby */
  let at: Map<T, number> | null = null;
  const runs: Run<T>[] = [];
  let kept = 0;
  let i = 0;
  let j = 0;
  while (i < removed.length || j < added.length) {
    if (i < removed.length && j < added.length && removed[i] === added[j]) {
      i++;
      j++;
      continue;
    }
    // where the two line up again: within a few records (most changes), else the next removed
    // record still found ahead in `added`
    let r = removed.length;
    let k = added.length;
    const near = i < removed.length && j < added.length ? lineUp(removed, added, i, j) : null;
    if (near) [r, k] = near;
    else if (i < removed.length && j < added.length) {
      if (!at) {
        at = new Map();
        for (let n = added.length - 1; n >= 0; n--) at.set(added[n], n);
      }
      for (r = i; r < removed.length; r++) {
        const found = at.get(removed[r]);
        if (found !== undefined && found >= j) {
          k = found;
          break;
        }
      }
    }
    runs.push({ start: start + j, del: r - i, add: added.slice(j, k) });
    kept += k - j;
    i = r;
    j = k;
  }
  return kept < added.length ? runs : null;
}

/** the runs found for each `added` list, while the list lives: undo, the timelapse and a shared drawing ask about the same edit */
const found = new WeakMap<object, { readonly removed: WeakRef<object>; readonly start: number; readonly runs: readonly Run<unknown>[] | null }>();

/** changedRuns, found once for whoever asks about the same two lists: neither they nor the runs may be written into. */
export function sharedRuns<T>(start: number, removed: readonly T[], added: readonly T[]): readonly Run<T>[] | null {
  const known = found.get(added);
  if (known && known.removed.deref() === removed) {
    const runs = known.runs as readonly Run<T>[] | null;
    const by = start - known.start;
    return by && runs ? runs.map((r) => ({ start: r.start + by, del: r.del, add: r.add })) : runs;
  }
  const runs = changedRuns(start, removed, added);
  found.set(added, { removed: new WeakRef(removed), start, runs });
  return runs;
}

/**
 * Gives sharedRuns the runs of an edit whose maker knows them (`splices`: in order, each start where it is before any applies),
 * so nobody compares the two lists for them. Runs reaching outside the lists (`start` on) are not taken: they are looked for.
 */
export function noteRuns<T>(start: number, removed: readonly T[], added: readonly T[], splices: readonly Splice[]): void {
  const runs: Run<T>[] = [];
  let net = 0;
  let kept = 0;
  for (const x of splices) {
    const at = x.start - start;
    if (at < 0 || at + x.del > removed.length) return;
    runs.push({ start: x.start + net, del: x.del, add: added.slice(at + net, at + net + x.add) });
    net += x.add - x.del;
    kept += x.add;
  }
  // (the lists' lengths agree with the runs, or these are another edit's)
  if (added.length - removed.length !== net) return;
  found.set(added, { removed: new WeakRef(removed), start, runs: kept < added.length ? runs : null });
}

/** how far ahead changedRuns looks for the two lists to line up before it indexes them */
const LINE_UP = 64;

/** The nearest positions from i in `removed` and j in `added` holding the same record, if within LINE_UP of both. */
function lineUp<T>(removed: readonly T[], added: readonly T[], i: number, j: number): [number, number] | null {
  for (let d = 1; d <= 2 * LINE_UP; d++) {
    for (let a = Math.max(0, d - LINE_UP); a <= Math.min(d, LINE_UP); a++) {
      const r = i + a;
      const k = j + d - a;
      if (r < removed.length && k < added.length && removed[r] === added[k]) return [r, k];
    }
  }
  return null;
}
