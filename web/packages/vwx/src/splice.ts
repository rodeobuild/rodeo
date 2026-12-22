// Splices on the record list, and how two made at the same time combine (spliceTs.ts says how).
//
// The splices' arithmetic has a Rust port (../rust/src/splice.rs, ops 1220 to 1227). Each export here runs there once a
// program hands the module to wasm.ts, and its ...Ts body (spliceTs.ts, the TypeScript) until then, or when the module
// hands a value over. Same values to the bit. changedSpan, changedRuns, applyRuns and invertRuns stay TypeScript: they
// compare records by identity. The collaboration server imports spliceTs.ts, which needs no module.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";
import { basedTs, inOrderTs, joinRunsTs, joinSpansTs, sequencedTs, spanOfRunsTs, transformRunsTs, transformSpliceTs, type Span, type Splice } from "./spliceTs.ts";

export * from "./spliceTs.ts";

/** The Span `runs` (in order, each where it starts before any applies) change in a list of `n` items. */
export function spanOfRuns(runs: readonly Splice[], n: number): Span {
  const out = wasm.call(1220, [runs, n]);
  return out === NO_WASM ? spanOfRunsTs(runs, n) : (out as Span);
}

/**
 * A Span for two changes one after the other: `a` from a first list to a second, `b` from the second to a third. Always the
 * TypeScript: it is five sums, asked on every edit, and a call (op 1221, kept for the check) costs many times that. It cost
 * far more where a caller's span carried its lists too (model.ts's idxSpan), as the call then sent both of them whole:
 * 0.4 ms an edit on a small house, 1.35 s of a Revit file's rooms (2026-12-22).
 */
export function joinSpans(a: Span, b: Span): Span {
  return joinSpansTs(a, b);
}

/**
 * Rewrites `op` so it applies after `prior`, both having been made against the
 * same list, or null when they touch the same records. Two insertions at one
 * index go in priority order: `opFirst` puts `op`'s records before `prior`'s.
 */
export function transformSplice(op: Splice, prior: Splice, opFirst: boolean): Splice | null {
  const out = wasm.call(1222, [op, prior, opFirst]);
  return out === NO_WASM ? transformSpliceTs(op, prior, opFirst) : (out as Splice | null);
}

/**
 * Whether runs are in order: each starts at or after the records the one before it put in. A
 * change's runs always are; the server refuses others.
 */
export function inOrder(runs: readonly Splice[]): boolean {
  const out = wasm.call(1223, [runs]);
  return out === NO_WASM ? inOrderTs(runs) : (out as boolean);
}

/** In-order runs with each start where it is in the list before any of them applies. */
export function based(runs: readonly Splice[]): Splice[] {
  const out = wasm.call(1224, [runs]);
  return out === NO_WASM ? basedTs(runs) : (out as Splice[]);
}

/** In-order runs given with each start where it is in the list before any of them applies, at the positions the runs before each leave. */
export function sequenced(runs: readonly Splice[]): Splice[] {
  const out = wasm.call(1225, [runs]);
  return out === NO_WASM ? sequencedTs(runs) : (out as Splice[]);
}

/** Two in-order changes of the same list that touch different records, as one change in order. */
export function joinRuns(a: readonly Splice[], b: readonly Splice[]): Splice[] {
  const out = wasm.call(1226, [a, b]);
  return out === NO_WASM ? joinRunsTs(a, b) : (out as Splice[]);
}

/**
 * Rewrites the in-order runs of `op` so they apply after those of `prior`, both made against the
 * same list, or null when a run of one touches the records of a run of the other. With one run
 * each it is transformSplice.
 */
export function transformRuns(op: readonly Splice[], prior: readonly Splice[], opFirst: boolean): Splice[] | null {
  const out = wasm.call(1227, [op, prior, opFirst]);
  return out === NO_WASM ? transformRunsTs(op, prior, opFirst) : (out as Splice[] | null);
}
