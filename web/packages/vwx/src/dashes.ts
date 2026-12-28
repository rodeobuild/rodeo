// A line type's dash pattern as a Rodeo line type takes it, for every reader whose lines are dashed (DXF and DWG
// line types, PDF dashes, a Rhino or other model file's linetypes). No DOM and nothing else imported, so a small
// module can make line types without loading a reader.

import { NO_WASM } from "@rodeo.build/format";
import type { EditSession } from "./index.ts";
import { wasm } from "./wasm.ts";

/** A dot in a line type, in paper inches, when it becomes a Rodeo line type; less where the gaps are small (dotOf). */
const DOT = 0.01;
/** Most dash and gap pairs a Rodeo line type holds (see writeLineType). */
const MAX_PAIRS = 5;

/**
 * A line type's pattern, as DXF writes one (dashes positive, gaps negative, dots 0) as a Rodeo line type's:
 * alternating dash and gap lengths in paper inches (`k` per file unit), from a dash, neighbours of
 * one kind run together and a dot a short dash (dotOf); at most MAX_PAIRS pairs. Null when it has no gap.
 * Runs in Rust (dashes.rs, op 1400) once the module is in use.
 */
export function paperDashes(pattern: readonly number[], k: number): number[] | null {
  const out = wasm.call(1400, [pattern, k]);
  return out === NO_WASM ? paperDashesTs(pattern, k) : (out as number[] | null);
}

/**
 * paperDashes for many patterns at one scale, in one module call (op 1429, dashes.rs): one result per pattern, in order.
 * dashesCache gathers a file's patterns into one of these.
 */
export function paperDashesMany(patterns: readonly (readonly number[])[], k: number): (number[] | null)[] {
  const out = wasm.call(1429, [patterns, k]);
  return out === NO_WASM ? patterns.map((p) => paperDashesTs(p, k)) : (out as (number[] | null)[]);
}

/**
 * The paperDashes results of one scale, kept by pattern. `prime` takes a file's patterns and works out the ones not yet
 * kept in one module call (paperDashesMany); `of` answers from the kept results, or one call for a pattern not primed.
 */
export function dashesCache(k: number): { prime(patterns: readonly (readonly number[])[]): void; of(pattern: readonly number[]): number[] | null } {
  const kept = new Map<string, number[] | null>();
  return {
    prime(patterns) {
      const seen = new Set<string>();
      const todo: (readonly number[])[] = [];
      for (const p of patterns) {
        const key = p.join(",");
        if (kept.has(key) || seen.has(key)) continue;
        seen.add(key);
        todo.push(p);
      }
      if (todo.length === 0) return;
      const got = paperDashesMany(todo, k);
      todo.forEach((p, i) => kept.set(p.join(","), got[i]));
    },
    of(pattern) {
      const key = pattern.join(",");
      return kept.has(key) ? kept.get(key)! : paperDashes(pattern, k);
    },
  };
}

/** A style maker: the line style of one item (a line type, or a pattern), and `prime` to gather a list's patterns first. */
export interface StyleMaker<T> {
  (item: T): number;
  prime(items: readonly T[]): void;
}

/**
 * How long a pattern's dots are drawn: DOT, or a quarter of its shortest gap when that is less, so the dots of a small
 * scale don't run together and look like dashes (a dot type at LTSCALE 1 on a 1:100 layer).
 */
function dotOf(pattern: readonly number[], k: number): number {
  let dot = DOT;
  for (const d of pattern) {
    const most = d < 0 ? (-d * k) / 4 : DOT;
    if (most < dot) dot = most;
  }
  return dot;
}

export function paperDashesTs(pattern: readonly number[], k: number): number[] | null {
  const dot = dotOf(pattern, k);
  const runs: { dash: boolean; len: number }[] = [];
  for (const d of pattern) {
    const dash = d >= 0;
    const len = d === 0 ? dot : Math.abs(d) * k;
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
): StyleMaker<NamedDashes | null> {
  const made = new Map<string, number>();
  const dashesOf = dashesCache(mmPerUnit / 25.4 / (layerScale > 0 ? layerScale : 1));
  const styleOf = (lt: NamedDashes | null): number => {
    const dashes = lt ? dashesOf.of(lt.dashes) : null;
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
  return Object.assign(styleOf, {
    prime: (lts: readonly (NamedDashes | null)[]) => dashesOf.prime(lts.flatMap((lt) => (lt ? [lt.dashes] : []))),
  });
}
