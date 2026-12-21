// The editor's conduit sizing calculator's maths (src/app/conduitSizing.ts): the fill the NEC's Chapter 9 Table 1 suggests for a
// count of wires in conduits, and the conduit that a wire area needs at a fill (its actual diameter, and the smallest trade size
// of the kind that holds it). Pure: no DOM, no words. suggestedFill and conduitFor run in geom.wasm (module 29, ops 2904 and
// 2905, rust/src/conductor.rs) once the module is handed over, and in TypeScript (...Ts) until then; both give the same values
// to the bit. The wire and conduit tables, and the words, stay in the editor.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A conduit kind's trade sizes: [trade size in inches, metric designator, total inside area in sq in]. */
export interface ConduitSizes {
  readonly sizes: readonly (readonly [string, number, number])[];
}

export interface ConduitAnswer {
  /** the inside area one conduit must have, sq in */
  readonly area: number;
  /** the inside diameter that gives it, inches */
  readonly diameter: number;
  /** the smallest trade size of the kind that holds it; null past its largest */
  readonly trade: { readonly size: string; readonly metric: number; readonly area: number } | null;
}

/** NEC Chapter 9, Table 1's fill, in percent, for `wires` in `conduits`: as many wires as the fullest conduit holds. */
export function suggestedFill(wires: number, conduits: number): number {
  const out = wasm.call(2904, [wires, conduits]);
  return out !== NO_WASM ? (out as number) : suggestedFillTs(wires, conduits);
}
export function suggestedFillTs(wires: number, conduits: number): number {
  const each = Math.ceil(wires / Math.max(1, conduits));
  return each <= 1 ? 53 : each === 2 ? 31 : 40;
}

/** The conduit that `conduits` of the kind need to share wires of `wireArea` sq in in all at `fill` percent; null when a value is out of range. */
export function conduitFor(wireArea: number, conduits: number, fill: number, kind: ConduitSizes): ConduitAnswer | null {
  const areas = kind.sizes.map((s) => s[2]);
  const out = wasm.call(2905, [wireArea, conduits, fill, areas]);
  if (out === NO_WASM) return conduitForTs(wireArea, conduits, fill, kind);
  if (out === null) return null;
  const r = out as number[];
  const hit = r[2] >= 0 ? kind.sizes[r[2]] : null;
  return { area: r[0], diameter: r[1], trade: hit ? { size: hit[0], metric: hit[1], area: hit[2] } : null };
}

/** conduitFor's TypeScript body (the one that runs without geom.wasm). */
export function conduitForTs(wireArea: number, conduits: number, fill: number, kind: ConduitSizes): ConduitAnswer | null {
  if (!(wireArea > 0 && conduits >= 1 && Number.isInteger(conduits) && fill > 0 && fill <= 100)) return null;
  const area = wireArea / conduits / (fill / 100);
  const hit = kind.sizes.find(([, , a]) => a >= area);
  return { area, diameter: Math.sqrt((4 * area) / Math.PI), trade: hit ? { size: hit[0], metric: hit[1], area: hit[2] } : null };
}
