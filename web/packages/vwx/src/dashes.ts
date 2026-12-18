// A line type's dash pattern as a Rodeo line type takes it, for every reader whose lines are dashed (DXF and DWG
// line types, PDF dashes, a Rhino or other model file's linetypes). No DOM and nothing else imported, so a small
// module can make line types without loading a reader.

import { NO_WASM } from "@rodeo.build/format";
import type { EditSession } from "./index.ts";
import { wasm } from "./wasm.ts";

/** A dot in a line type, in paper inches, when it becomes a Rodeo line type. */
const DOT = 0.01;
/** Most dash and gap pairs a Rodeo line type holds (see writeLineType). */
const MAX_PAIRS = 5;

/**
 * A line type's pattern, as DXF writes one (dashes positive, gaps negative, dots 0) as a Rodeo line type's:
 * alternating dash and gap lengths in paper inches (`k` per file unit), from a dash, neighbours of
 * one kind run together and a dot a short dash; at most MAX_PAIRS pairs. Null when it has no gap.
 * Runs in Rust (dashes.rs, op 1400) once the module is in use.
 */
export function paperDashes(pattern: readonly number[], k: number): number[] | null {
  const out = wasm.call(1400, [pattern, k]);
  return out === NO_WASM ? paperDashesTs(pattern, k) : (out as number[] | null);
}

export function paperDashesTs(pattern: readonly number[], k: number): number[] | null {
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

/** A file's line type: its name, and its pattern in file units (dashes positive, gaps negative, dots 0), as DXF writes one. */
export interface NamedDashes {
  readonly name: string;
  readonly dashes: readonly number[];
}

/**
 * The line style each line type of a file (a DXF's, a Rhino file's) draws with: one of the drawing's line types with the
 * same dashes, or a new one named after it (from the drawing's first line type, or core's own template in a drawing
 * that has none). `mmPerUnit` and `layerScale` turn the file's dashes into paper inches; `previews` gives a new line
 * type's resource-browser pictures (none in a headless conversion).
 */
export function lineStyleMaker(
  s: EditSession,
  mmPerUnit: number,
  layerScale: number,
  previews: (dashes: readonly number[]) => ReadonlyMap<number, Uint8Array> = () => new Map(),
): (lt: NamedDashes | null) => number {
  const made = new Map<string, number>();
  return (lt) => {
    const dashes = lt ? paperDashes(lt.dashes, mmPerUnit / 25.4 / (layerScale > 0 ? layerScale : 1)) : null;
    if (!lt || !dashes) return 2;
    const key = `${lt.name}|${dashes.join(",")}`;
    const known = made.get(key);
    if (known !== undefined) return known;
    const types = s.doc.lineTypes();
    const same = types.find((t) => t.dashes.length === dashes.length && t.dashes.every((v, i) => Math.abs(v - dashes[i]) <= 1e-6 * Math.max(1, v)));
    let style = same?.style ?? 2;
    if (!same) {
      const taken = (n: string): boolean =>
        (s.doc.classRefs ? s.doc.classRefs() : s.doc.classes()).some((c) => c.name === n) || s.doc.layers().some((l) => l.name === n) || s.doc.resources().some((r) => r.name === n);
      const name = [lt.name, ...[2, 3, 4, 5, 6, 7, 8, 9].map((k) => `${lt.name} ${k}`)].find((n) => !taken(n));
      try {
        if (name) style = -s.createLineType(name, dashes, previews(dashes));
      } catch {
        // a line type that cannot be made draws solid
      }
    }
    made.set(key, style);
    return style;
  };
}
