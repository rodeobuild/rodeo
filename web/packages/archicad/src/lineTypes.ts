// An Archicad line type as Rodeo's dashes (packages/vwx/src/dashes.ts). A dashed line type keeps its dashes and dots
// in each period (VBAttr::LineType's groups: a dash is a start and a length, a dot a start with length 0);
// a symbol line type (kind 3) keeps its runs, the parts of its period drawn as a line. Its symbols (the pieces
// of kinds 7, 9, 11 and 12 in each period) are laid along the line by symbolLines.ts, beside the dashes. Rodeo's
// line types hold dashes only. A solid line type, or a symbol line type with no runs, has no dashes here (the
// import draws its symbols alone where it has some, and the line solid where it has none).
//
// Lengths: a fixed-size line type's are millimetres on paper. A model-scaled one's are metres of the model
// (Archicad stores the model in metres), so they become model millimetres here, and the import lays them on
// paper at the drawing's scale (archicadImport.ts). Archicad's definition scale is not applied to either kind: a
// fixed symbol type's items are the same size at definition scales 16, 48 and 100 (its height is 2.8222 mm in each of
// the Zigzag, Break and Slash types), and the model-scaled types that define at 50 (Insulation in the public Archicad 25 file;
// Batten and Ground line in the Archicad 28 Japan one) are read in metres of the model as the dashed ones are.

import type { ArchicadLineType } from "./attributes.ts";
import type { NamedDashes } from "@rodeo.build/vwx/dashes";

/** A line type's dashes: fixed (in paper millimetres) or scaled with the model (in model millimetres). */
export interface DashedLine extends NamedDashes {
  readonly scaled: boolean;
}

/** Most dash (or dot) and gap pairs one line type may hold: dashes.ts keeps five. */
const MAX_PAIRS = 5;
/** Lengths below this are the same point (the file's f64 values carry floating point noise). */
const EPS = 1e-9;
/** Archicad's metres to the millimetres a model-scaled line type's lengths are in. */
const METRES_TO_MM = 1000;
/**
 * A dot on paper, in millimetres: dashes.ts draws a dot (a zero length) as 0.01 inch, and a pattern of dots alone is
 * drawn solid there, so a fixed line type of dots only is given that length as a dash (0.254 mm = 0.01 inch).
 */
const DOT_MM = 0.254;

/** What one line type draws as: its dashes (null when it is drawn solid), and whether its symbols are left out. */
export interface LineTypeDashes {
  readonly line: DashedLine | null;
  /** a symbol line type: its symbols are laid by symbolLines.ts (its runs may be dashes here) */
  readonly symbols: boolean;
  /** why a line type that is not solid by kind is drawn solid, else null */
  readonly solidBecause: "symbols only" | "too many dashes" | "no dash" | null;
}

/**
 * A pattern's entries as dashes.ts reads them: it starts on a dash, and a gap where the period ends and the next begins is
 * one gap (dashes.ts turns the pattern to its first dash but does not join two gaps that meet there).
 */
function startOnDash(dashes: readonly number[]): number[] {
  const first = dashes.findIndex((v) => v >= 0);
  if (first < 0) return [...dashes];
  const out = [...dashes.slice(first), ...dashes.slice(0, first)];
  if (out.length > 1 && out[out.length - 1] < 0 && out[out.length - 2] < 0) {
    out[out.length - 2] += out[out.length - 1];
    out.pop();
  }
  return out;
}

/** A pattern: its dashes, dots and gaps in order, and how many dash or dot runs it has (the pair limit counts these). */
interface Pattern {
  readonly dashes: number[];
  readonly runs: number;
}

/** The dash pattern of runs (start and length within one period of `period` units), or null when the period is empty. */
function patternOfRuns(runs: readonly { start: number; length: number }[], period: number): Pattern | null {
  if (!(period > EPS)) return null;
  // a run's start folded into one period, its length clipped to the period; a negative length is no run
  // a run that reaches the period's end goes on from its start, so it is cut in two
  const folded = runs
    .filter((r) => Number.isFinite(r.start) && Number.isFinite(r.length) && r.length >= 0)
    .flatMap((r) => {
      const start = ((r.start % period) + period) % period;
      const len = Math.min(r.length, period);
      if (start + len <= period) return [{ start, end: start + len }];
      return [
        { start, end: period },
        { start: 0, end: start + len - period },
      ];
    })
    .sort((a, b) => a.start - b.start);
  // runs that overlap are one run, and a dot inside a dash is part of it
  const merged: { start: number; end: number }[] = [];
  for (const f of folded) {
    const last = merged[merged.length - 1];
    if (last && f.start <= last.end + EPS) last.end = Math.max(last.end, f.end);
    else merged.push({ ...f });
  }
  // walk the period: a gap before each run that starts after the cursor, then the run (a dot when it has no length)
  const dashes: number[] = [];
  let cursor = 0;
  for (const m of merged) {
    if (m.start > cursor + EPS) dashes.push(-(m.start - cursor));
    const len = m.end - m.start;
    dashes.push(len > EPS ? len : 0);
    cursor = m.end;
  }
  if (period - cursor > EPS) dashes.push(-(period - cursor));
  return { dashes: startOnDash(dashes), runs: merged.length };
}

/**
 * The dashes of a line type: a dashed type's dashes and dots, a symbol type's runs; drawn solid (line null)
 * for a solid type, a symbol type with no runs, a pattern with no gap or no dash, or one with more dash pairs
 * than a Rodeo line type holds. `symbols` says the type has symbols that are left out.
 */
export function dashesOfLineType(t: ArchicadLineType): LineTypeDashes {
  if (t.kind === "solid") return { line: null, symbols: false, solidBecause: null };
  const unit = t.scaled ? METRES_TO_MM : 1;
  const runs =
    t.kind === "dashed"
      ? t.segments.map((s) => ({ start: s.start * unit, length: s.length * unit }))
      : (t.symbol?.items ?? []).flatMap((i) => (i.kind === "run" ? [{ start: i.start * unit, length: i.length * unit }] : []));
  const symbols = t.kind === "symbol";
  if (symbols && runs.length === 0) return { line: null, symbols, solidBecause: "symbols only" };
  const pattern = patternOfRuns(runs, t.period * unit);
  if (!pattern) return { line: null, symbols, solidBecause: "no dash" };
  if (pattern.runs > MAX_PAIRS) return { line: null, symbols, solidBecause: "too many dashes" };
  // a pattern with no gap is one dash over the whole period: solid
  if (!pattern.dashes.some((v) => v < 0)) return { line: null, symbols, solidBecause: null };
  // dots only: a fixed line type's dots take the shared dot length, taken out of the gap so the period stays the same;
  // a scaled one's would need the view scale, so it is solid
  if (!pattern.dashes.some((v) => v > 0)) {
    if (t.scaled) return { line: null, symbols, solidBecause: "no dash" };
    const dots = pattern.dashes.filter((v) => v === 0).length;
    const dashes = pattern.dashes.map((v) => (v === 0 ? DOT_MM : v));
    const gap = dashes.findIndex((v) => v < 0);
    if (gap >= 0) dashes[gap] = Math.min(-1e-6, dashes[gap] + dots * DOT_MM);
    return { line: { name: t.name, dashes, scaled: false }, symbols, solidBecause: null };
  }
  return { line: { name: t.name, dashes: pattern.dashes, scaled: t.scaled }, symbols, solidBecause: null };
}
