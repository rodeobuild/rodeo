// A line type's dash pattern as a Rodeo line type takes it, for every reader whose lines are dashed (DXF and DWG
// line types, PDF dashes, a Rhino or other model file's linetypes). No DOM and nothing else imported, so a small
// module can make line types without loading a reader.

/** A dot in a line type, in paper inches, when it becomes a Rodeo line type. */
const DOT = 0.01;
/** Most dash and gap pairs a Rodeo line type holds (see writeLineType). */
const MAX_PAIRS = 5;

/**
 * A line type's pattern, as DXF writes one (dashes positive, gaps negative, dots 0) as a Rodeo line type's:
 * alternating dash and gap lengths in paper inches (`k` per file unit), from a dash, neighbours of
 * one kind run together and a dot a short dash; at most MAX_PAIRS pairs. Null when it has no gap.
 */
export function paperDashes(pattern: readonly number[], k: number): number[] | null {
  const runs: { dash: boolean; len: number }[] = [];
  for (const d of pattern) {
    const dash = d >= 0;
    const len = d === 0 ? DOT : Math.abs(d) * k;
    const last = runs[runs.length - 1];
    if (last && last.dash === dash) last.len += len;
    else runs.push({ dash, len });
  }
  // start on a dash; a dash at both ends is one dash across the repeat
  const first = runs.findIndex((r) => r.dash);
  if (first < 0 || !runs.some((r) => !r.dash)) return null;
  const turned = [...runs.slice(first), ...runs.slice(0, first)];
  if (turned.length > 1 && turned[turned.length - 1].dash) turned[0].len += turned.pop()?.len ?? 0;
  const out = turned.slice(0, 2 * MAX_PAIRS).map((r) => +r.len.toPrecision(9));
  return out.length >= 2 && out.some((v) => v > 0) ? out : null;
}
