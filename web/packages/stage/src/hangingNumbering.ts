// The sums behind a hanging position: the order its devices are numbered in, the numbers, which position a
// point is over and what hangs on it weighs. Kept apart from the page so a check can run it.

import { NO_WASM } from "@rodeo.build/format";
import type { BBox, Pt } from "@rodeo.build/vwx";
import { wasm } from "./wasm.ts";

export const NUMBER_DIRECTIONS = ["Left to Right", "Right to Left", "Bottom to Top", "Top to Bottom"] as const;
export type NumberDirection = (typeof NUMBER_DIRECTIONS)[number];

/** two points this near along the way they're numbered count as level, mm */
const LEVEL_MM = 1;
/** the most unit numbers a position may take: more would never finish (stage.wasm refuses it too) */
export const MAX_UNIT_NUMBERS = 100000;

/**
 * `items` in numbering order, going the way the page shows them: `turn` is the plan's rotation on the page,
 * radians. Those level with each other go left to right, or bottom to top. From stage.wasm when it is in use, in one call.
 */
export function numberOrder<T extends { readonly at: Pt }>(items: readonly T[], direction: NumberDirection, turn = 0): T[] {
  const flat = new Float64Array(3 + 2 * items.length);
  flat[0] = items.length;
  const code = NUMBER_DIRECTIONS.indexOf(direction);
  flat[1] = code < 0 ? 4 : code; // any other direction numbers as Bottom to Top does, as the TypeScript body does
  flat[2] = turn;
  items.forEach((item, k) => {
    flat[3 + 2 * k] = item.at.x;
    flat[4 + 2 * k] = item.at.y;
  });
  const out = wasm.call(4801, [flat]);
  if (out === NO_WASM) return numberOrderTs(items, direction, turn);
  const f = out as Float64Array;
  const ordered: T[] = [];
  for (let i = 0; i < f.length; i++) ordered.push(items[f[i]!]!);
  return ordered;
}

/** numberOrder's TypeScript body (the one that runs without stage.wasm). */
export function numberOrderTs<T extends { readonly at: Pt }>(items: readonly T[], direction: NumberDirection, turn = 0): T[] {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const across = direction === "Left to Right" || direction === "Right to Left";
  const sign = direction === "Right to Left" || direction === "Top to Bottom" ? -1 : 1;
  const keyed = items.map((item) => {
    const page = { x: item.at.x * c - item.at.y * s, y: item.at.x * s + item.at.y * c };
    return { item, along: across ? page.x : page.y, beside: across ? page.y : page.x };
  });
  keyed.sort((a, b) => (Math.abs(a.along - b.along) > LEVEL_MM ? sign * (a.along - b.along) : a.beside - b.beside));
  return keyed.map((k) => k.item);
}

/**
 * `count` unit numbers from `start`, `step` apart, without a binary fraction's tail. From stage.wasm when it is in use (the
 * numbers; the text is written here). A count above MAX_UNIT_NUMBERS is refused.
 */
export function unitNumbers(start: number, step: number, count: number): string[] {
  if (count > MAX_UNIT_NUMBERS) throw new RangeError(`a position takes at most ${MAX_UNIT_NUMBERS} unit numbers`);
  const flat = new Float64Array([start, step, count]);
  const out = wasm.call(4802, [flat]);
  if (out === NO_WASM) return unitNumbersTs(start, step, count);
  return Array.from(out as Float64Array, (n) => String(n));
}

/** unitNumbers' TypeScript body (the one that runs without stage.wasm). */
export function unitNumbersTs(start: number, step: number, count: number): string[] {
  if (count > MAX_UNIT_NUMBERS) throw new RangeError(`a position takes at most ${MAX_UNIT_NUMBERS} unit numbers`);
  return Array.from({ length: count }, (_, i) => String(Number((start + i * step).toFixed(6))));
}

/** Whether `p` is in `box` or within `pad` of it. */
export function within(p: Pt, box: BBox, pad: number): boolean {
  return p.x >= box.x0 - pad && p.x <= box.x1 + pad && p.y >= box.y0 - pad && p.y <= box.y1 + pad;
}

/** The position `p` is over: where boxes overlap, the smallest, as the one most nearly under it. From stage.wasm when in use. */
export function positionUnder<T extends { readonly box: BBox }>(positions: readonly T[], p: Pt, pad: number): T | null {
  const flat = new Float64Array(4 + 4 * positions.length);
  flat[0] = positions.length;
  flat[1] = p.x;
  flat[2] = p.y;
  flat[3] = pad;
  positions.forEach((q, k) => {
    flat[4 + 4 * k] = q.box.x0;
    flat[5 + 4 * k] = q.box.y0;
    flat[6 + 4 * k] = q.box.x1;
    flat[7 + 4 * k] = q.box.y1;
  });
  const out = wasm.call(4803, [flat]);
  if (out === NO_WASM) return positionUnderTs(positions, p, pad);
  const i = (out as Float64Array)[0]!;
  return i < 0 ? null : positions[i]!;
}

/** positionUnder's TypeScript body (the one that runs without stage.wasm). */
export function positionUnderTs<T extends { readonly box: BBox }>(positions: readonly T[], p: Pt, pad: number): T | null {
  const area = (b: BBox): number => (b.x1 - b.x0 + 2 * pad) * (b.y1 - b.y0 + 2 * pad);
  return positions.filter((q) => within(p, q.box, pad)).sort((a, b) => area(a.box) - area(b.box))[0] ?? null;
}

/** What the devices weigh together, as Object Info shows it. From stage.wasm when it is in use (the sum; the text is here). */
export function hungWeight(devices: readonly { readonly weightKg: number }[]): string {
  const flat = Float64Array.from(devices, (d) => d.weightKg);
  const out = wasm.call(4804, [flat]);
  const kg = out === NO_WASM ? hungWeightKg(devices) : (out as Float64Array)[0]!;
  return `${kg} kg`;
}

/** The devices' weight, a number to one decimal place (hungWeight's TypeScript sum). */
function hungWeightKg(devices: readonly { readonly weightKg: number }[]): number {
  const kg = devices.reduce((sum, d) => sum + (Number.isFinite(d.weightKg) ? d.weightKg : 0), 0);
  return Number(kg.toFixed(1));
}

/** hungWeight's TypeScript body (the one that runs without stage.wasm). */
export function hungWeightTs(devices: readonly { readonly weightKg: number }[]): string {
  return `${hungWeightKg(devices)} kg`;
}

/**
 * The least z of triangle corners given as x, y, z triples (the shapes' 3D faces), or null when there are none. From
 * stage.wasm when it is in use (one number, or none).
 */
export function lowestZ(corners: ArrayLike<number>): number | null {
  const flat = Float64Array.from(corners);
  const out = wasm.call(4805, [flat]);
  if (out === NO_WASM) return lowestZTs(corners);
  const f = out as Float64Array;
  return f.length ? f[0]! : null;
}

/** lowestZ's TypeScript body (the one that runs without stage.wasm). */
export function lowestZTs(corners: ArrayLike<number>): number | null {
  let low: number | null = null;
  for (let i = 2; i < corners.length; i += 3) if (low === null || corners[i]! < low) low = corners[i]!;
  return low;
}

/** `name`, with a number on the end if it's taken. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`)) return `${name} ${n}`;
}
