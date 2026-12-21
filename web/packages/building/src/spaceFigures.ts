// The pure figures of a Space and the point its label sits at, from a ring on the drawing (in the room's own frame): the
// area, perimeter and the sides of the rectangle round it (spaces.ts's figuresOf, drawn on the room's net boundary), and the
// label's point (spaceDraw.ts's labelPoint: its handle when that lies in the room, else the room's centroid). building.wasm's
// ops 4101 and 4102 (rust/src/space_figures.rs) give the same values to the bit, one call per redraw; the TypeScript below
// runs when the module is not in use or hands the call over.

import type { Pt } from "@rodeo.build/vwx";
import { insideRingTs, centroidOfTs } from "@rodeo.build/vwx/space";
import { NO_WASM } from "@rodeo.build/format";
import { flatRing, ringAreaTs } from "./wallPolys.ts";
import { wasm } from "./wasm.ts";

/** A room's figures from its ring, mm and mm²: the ring's area, its perimeter, and the sides of the rectangle round it, the longer first. */
export interface RoomFigures {
  readonly area: number;
  readonly perimeter: number;
  readonly length: number;
  readonly width: number;
}

/** roomFigures' TypeScript body (the one that runs without building.wasm). */
export function roomFiguresTs(ring: readonly Pt[]): RoomFigures {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const perimeter = ring.reduce((a, p, i) => a + Math.hypot(ring[(i + 1) % ring.length].x - p.x, ring[(i + 1) % ring.length].y - p.y), 0);
  const across = Math.max(...xs) - Math.min(...xs);
  const up = Math.max(...ys) - Math.min(...ys);
  return { area: ringAreaTs(ring), perimeter, length: Math.max(across, up), width: Math.min(across, up) };
}

/** A room's figures from its ring (spaces.ts's figuresOf): one call to building.wasm (op 4101). */
export function roomFigures(ring: readonly Pt[]): RoomFigures {
  const out = wasm.call(4101, [flatRing(ring)]);
  return out === NO_WASM ? roomFiguresTs(ring) : (out as RoomFigures);
}

/** labelPoint's TypeScript body: the handle when it is set and lies in the room, else the room's centroid. */
export function labelPointTs(handle: Pt, ring: readonly Pt[]): Pt {
  return (handle.x !== 0 || handle.y !== 0) && insideRingTs(handle, ring) ? handle : centroidOfTs(ring);
}

/** Where a Space's label sits in its own frame (spaceDraw.ts's labelPoint): one call to building.wasm (op 4102). */
export function labelPointOf(handle: Pt, ring: readonly Pt[]): Pt {
  const out = wasm.call(4102, [Float64Array.from([handle.x, handle.y]), flatRing(ring)]);
  return out === NO_WASM ? labelPointTs(handle, ring) : (out as Pt);
}
