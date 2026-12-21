// The number loops behind the show audit (the editor's docs/audit.ts): which DMX ranges overlap, and how far each piece of
// scenery's sides run over the door. The findings' words stay with the caller. From stage.wasm when it is in use (module
// 62, ops 6201 and 6202), else the TypeScript bodies here, which give the same numbers in the same order.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** A DMX range: its universe, its first channel and its last (the address plus the footprint, less one). */
export interface DmxRange {
  readonly universe: number;
  readonly address: number;
  readonly end: number;
}

/** Two ranges that share channels: their indexes in the list (the earlier first), and the first and last channel they share. */
export interface Overlap {
  readonly i: number;
  readonly j: number;
  readonly lo: number;
  readonly hi: number;
}

/** A flat's thickness, which the shop keeps no value for (mm) */
export const FLAT_THICK_MM = 100;

/**
 * The overlapping pairs of ranges, in the order the loops find them. The list must be sorted by universe, then address: a
 * range that starts past the end of the one before, or on another universe, ends that one's run.
 */
// The fast lane's input (made again only when the list's length changes) and answer (grown when a list has more pairs):
// kept between calls, so no array is made per call.
let OVERLAP_IN = new Float64Array(0);
let OVERLAP_OUT = new Float64Array(1024); // room for 256 pairs: a list with more grows it once (a second call)

export function overlapsOf(ranges: readonly DmxRange[]): Overlap[] {
  const t = overlapTable(ranges.length);
  for (let k = 0; k < ranges.length; k++) {
    const r = ranges[k]!;
    t[1 + 3 * k] = r.universe;
    t[2 + 3 * k] = r.address;
    t[3 + 3 * k] = r.end;
  }
  return overlapsOfTable(t);
}

/**
 * The kept table overlapsOfTable reads: the count of ranges, then universe, address and end for each, in the order the
 * list is sorted in. A caller writes its ranges straight into it (no range object made); the same buffer serves every call
 * of the same count.
 */
export function overlapTable(count: number): Float64Array {
  const n = 1 + 3 * count;
  if (OVERLAP_IN.length !== n) OVERLAP_IN = new Float64Array(n);
  OVERLAP_IN[0] = count;
  return OVERLAP_IN;
}

/** overlapsOf over a table from overlapTable, already written. */
export function overlapsOfTable(table: Float64Array): Overlap[] {
  let got = wasm.fastInto(6201, table, OVERLAP_OUT);
  if (got > OVERLAP_OUT.length) {
    OVERLAP_OUT = new Float64Array(got);
    got = wasm.fastInto(6201, table, OVERLAP_OUT);
  }
  if (got < 0) return overlapsOfTs(rangesOfTable(table));
  const pairs: Overlap[] = [];
  for (let k = 0; k < got; k += 4) pairs.push({ i: OVERLAP_OUT[k]!, j: OVERLAP_OUT[k + 1]!, lo: OVERLAP_OUT[k + 2]!, hi: OVERLAP_OUT[k + 3]! });
  return pairs;
}

/** The ranges a table from overlapTable holds, as objects (for the TypeScript body only). */
function rangesOfTable(table: Float64Array): DmxRange[] {
  const out: DmxRange[] = [];
  for (let k = 0; k < table[0]!; k++) out.push({ universe: table[1 + 3 * k]!, address: table[2 + 3 * k]!, end: table[3 + 3 * k]! });
  return out;
}

/** overlapsOf's TypeScript body (the one that runs without stage.wasm). */
export function overlapsOfTs(ranges: readonly DmxRange[]): Overlap[] {
  const pairs: Overlap[] = [];
  for (let i = 0; i < ranges.length; i++) {
    const a = ranges[i]!;
    for (let j = i + 1; j < ranges.length; j++) {
      const b = ranges[j]!;
      if (b.universe !== a.universe || b.address > a.end) break;
      pairs.push({ i, j, lo: b.address, hi: Math.min(a.end, b.end) });
    }
  }
  return pairs;
}

/** A piece of scenery: a flat (true) or a platform, with its sides and, for a platform, its stand. */
export interface DoorPiece {
  readonly flat: boolean;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly standMm: number;
}

/**
 * Each piece's sides over the door: its least side over the door's smaller side, and its middle side over its bigger side
 * (0 when it is not over). A flat's sides include FLAT_THICK_MM. From stage.wasm when it is in use.
 */
export function doorOversOf(doorSmall: number, doorBig: number, pieces: readonly DoorPiece[]): [number, number][] {
  const flat = new Float64Array(3 + 4 * pieces.length);
  flat[0] = doorSmall;
  flat[1] = doorBig;
  flat[2] = pieces.length;
  pieces.forEach((p, k) => {
    flat[3 + 4 * k] = p.flat ? 1 : 0;
    flat[4 + 4 * k] = p.widthMm;
    flat[5 + 4 * k] = p.heightMm;
    flat[6 + 4 * k] = p.standMm;
  });
  const out = wasm.fast(6202, flat);
  if (out === NO_WASM) return doorOversOfTs(doorSmall, doorBig, pieces);
  const f = out as Float64Array;
  const overs: [number, number][] = [];
  for (let k = 0; k < pieces.length; k++) overs.push([f[2 * k]!, f[2 * k + 1]!]);
  return overs;
}

/** doorOversOf's TypeScript body (the one that runs without stage.wasm). */
export function doorOversOfTs(doorSmall: number, doorBig: number, pieces: readonly DoorPiece[]): [number, number][] {
  return pieces.map((p) => {
    const sides = p.flat ? [p.widthMm, p.heightMm, FLAT_THICK_MM] : [p.widthMm, p.heightMm, p.standMm];
    const [least = 0, middle = 0] = [...sides].sort((a, b) => a - b);
    return [least > doorSmall ? least : 0, middle > doorBig ? middle : 0];
  });
}
