// The audience's seats in the stage's frame, from its seat blocks (showTypes.ts). A straight block has
// rows across the house, each further row a row-spacing deeper into it. A curved block has rows as arcs
// about its centre (curveUpMm upstage of the plaster line; 0 means straight). Each row's eye rises by
// riseMm over the row in front. Row 1 is nearest the stage; seat 1 is on the audience's left (stage
// right, the lowest across). Pure: lengths in mm, across positive toward stage left, up upstage.

import type { Audience, SeatBlock } from "./showTypes.ts";
import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

/** One seat, in the stage's frame. */
export interface Seat {
  /** the block's name */
  readonly block: string;
  /** 1 for the row nearest the stage */
  readonly row: number;
  /** 1 on the audience's left (stage right) */
  readonly seat: number;
  /** positive toward stage left, mm */
  readonly across: number;
  /** positive upstage of the plaster line, mm (negative in the house) */
  readonly up: number;
  /** the eye above the stage floor, mm */
  readonly eyeMm: number;
}

/** Whether a block's rows are arcs (its curve centre is off the plaster line). */
export function isCurved(b: SeatBlock): boolean {
  return b.curveUpMm !== 0;
}

/** A block's seats, row by row from the stage, each row seat by seat. A block with an infinite row or seat count has none. */
export function blockSeats(b: SeatBlock): Seat[] {
  if (!Number.isFinite(b.rows) || !Number.isFinite(b.seatsPerRow)) return [];
  const rows = Math.max(0, Math.floor(b.rows));
  const perRow = Math.max(0, Math.floor(b.seatsPerRow));
  const first = { across: b.acrossMm, up: -b.downMm };
  const centre = { across: 0, up: b.curveUpMm };
  const radius = Math.hypot(first.across - centre.across, first.up - centre.up);
  const curved = isCurved(b) && radius > 0;
  // the first row's middle, as an angle about the centre (-90 degrees is straight downstage of it)
  const middle = Math.atan2(first.up - centre.up, first.across - centre.across);
  const out: Seat[] = [];
  for (let r = 0; r < rows; r++) {
    const eyeMm = b.eyeMm + r * b.riseMm;
    const R = radius + r * b.rowSpacingMm;
    for (let s = 0; s < perRow; s++) {
      // seats centred on the block's middle, spaced along the row (on the arc for a curve)
      const along = (s - (perRow - 1) / 2) * b.seatWidthMm;
      const at = curved
        ? { across: centre.across + R * Math.cos(middle + along / R), up: centre.up + R * Math.sin(middle + along / R) }
        : { across: b.acrossMm + along, up: first.up - r * b.rowSpacingMm };
      out.push({ block: b.name, row: r + 1, seat: s + 1, across: at.across, up: at.up, eyeMm });
    }
  }
  return out;
}

/** Every seat in the audience, block by block. */
export function seatsOf(audience: Audience): Seat[] {
  const n = audience.blocks.length;
  const flat = new Float64Array(1 + 9 * n);
  flat[0] = n;
  audience.blocks.forEach((b, k) => {
    flat.set([b.rows, b.seatsPerRow, b.acrossMm, b.downMm, b.curveUpMm, b.eyeMm, b.riseMm, b.rowSpacingMm, b.seatWidthMm], 1 + 9 * k);
  });
  const out = wasm.call(4001, [flat]);
  return out !== NO_WASM ? seatsOfFlat(out as Float64Array, audience) : seatsOfTs(audience);
}

/** The audience's seats from stage.wasm: a count, then six numbers a seat (its block's index, row, seat, across, up, eye). */
function seatsOfFlat(flat: ArrayLike<number>, audience: Audience): Seat[] {
  const n = flat[0]!;
  const out: Seat[] = [];
  for (let k = 0; k < n; k++) {
    const i = 1 + 6 * k;
    out.push({
      block: audience.blocks[flat[i]!]!.name,
      row: flat[i + 1]!,
      seat: flat[i + 2]!,
      across: flat[i + 3]!,
      up: flat[i + 4]!,
      eyeMm: flat[i + 5]!,
    });
  }
  return out;
}

/** seatsOf's TypeScript body (the one that runs without stage.wasm). */
export function seatsOfTs(audience: Audience): Seat[] {
  return audience.blocks.flatMap((b) => blockSeats(b));
}

/** How many seats the audience has. */
export function seatCount(audience: Audience): number {
  return audience.blocks.reduce((n, b) => n + Math.max(0, Math.floor(b.rows)) * Math.max(0, Math.floor(b.seatsPerRow)), 0);
}
