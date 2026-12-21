// Check-only: main's conduit sizing maths (suggestedFill, conduitFor), frozen from web/src/app/conduitSizing.ts at HEAD
// (before the move to geom). The check compares geom.wasm and conduitSizing.ts with these. Never imported by the app.

export interface ConduitType {
  readonly sizes: readonly (readonly [string, number, number])[];
}

/** NEC Chapter 9, Table 1's fill, in percent, for `wires` in `conduits`: as many wires as the fullest conduit holds. */
export function suggestedFill(wires: number, conduits: number): number {
  const each = Math.ceil(wires / Math.max(1, conduits));
  return each <= 1 ? 53 : each === 2 ? 31 : 40;
}

export interface ConduitAnswer {
  /** the inside area one conduit must have, sq in */
  readonly area: number;
  /** the inside diameter that gives it, inches */
  readonly diameter: number;
  /** the smallest trade size of the kind that holds it; null past its largest */
  readonly trade: { readonly size: string; readonly metric: number; readonly area: number } | null;
}

/** The conduit that `conduits` of the kind need to share wires of `wireArea` sq in in all at `fill` percent; null when a value is out of range. */
export function conduitFor(wireArea: number, conduits: number, fill: number, kind: ConduitType): ConduitAnswer | null {
  if (!(wireArea > 0 && conduits >= 1 && Number.isInteger(conduits) && fill > 0 && fill <= 100)) return null;
  const area = wireArea / conduits / (fill / 100);
  const hit = kind.sizes.find(([, , a]) => a >= area);
  return { area, diameter: Math.sqrt((4 * area) / Math.PI), trade: hit ? { size: hit[0], metric: hit[1], area: hit[2] } : null };
}
