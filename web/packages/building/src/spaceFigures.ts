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

/** The fast lane's input buffers, one per length (made once each, then reused: no array per call): the ring's corners as x, y pairs after `lead` numbers, the handle for labelPoint. */
const fastBufs: Float64Array[] = [];
function ringIn(ring: readonly Pt[], lead: 0 | 2, hx = 0, hy = 0): Float64Array {
  const n = lead + ring.length * 2;
  const a = (fastBufs[n] ??= new Float64Array(n));
  if (lead === 2) {
    a[0] = hx;
    a[1] = hy;
  }
  for (let k = 0; k < ring.length; k++) {
    a[lead + 2 * k] = ring[k]!.x;
    a[lead + 2 * k + 1] = ring[k]!.y;
  }
  return a;
}
const FIGURES_OUT = new Float64Array(4);
const LABEL_OUT = new Float64Array(2);

/** A room's figures from its ring (spaces.ts's figuresOf): building.wasm's fast lane (op 4101), else its general call (op 4101), else roomFiguresTs. */
export function roomFigures(ring: readonly Pt[]): RoomFigures {
  if (wasm.fastInto(4101, ringIn(ring, 0), FIGURES_OUT) === 4) return { area: FIGURES_OUT[0]!, perimeter: FIGURES_OUT[1]!, length: FIGURES_OUT[2]!, width: FIGURES_OUT[3]! };
  const out = wasm.call(4101, [flatRing(ring)]);
  return out === NO_WASM ? roomFiguresTs(ring) : (out as RoomFigures);
}

/** labelPoint's TypeScript body: the handle when it is set and lies in the room, else the room's centroid. */
export function labelPointTs(handle: Pt, ring: readonly Pt[]): Pt {
  return (handle.x !== 0 || handle.y !== 0) && insideRingTs(handle, ring) ? handle : centroidOfTs(ring);
}

/** Where a Space's label sits in its own frame (spaceDraw.ts's labelPoint): one call to building.wasm (op 4102). */
export function labelPointOf(handle: Pt, ring: readonly Pt[]): Pt {
  if (wasm.fastInto(4102, ringIn(ring, 2, handle.x, handle.y), LABEL_OUT) === 2) return { x: LABEL_OUT[0]!, y: LABEL_OUT[1]! };
  const out = wasm.call(4102, [Float64Array.from([handle.x, handle.y]), flatRing(ring)]);
  return out === NO_WASM ? labelPointTs(handle, ring) : (out as Pt);
}

/**
 * labelPointOf for a ring still on the drawing: each corner carried to the room's frame by `toLocal` straight into the fast
 * lane's buffer, so no local ring of objects is made for the call. The same answer as labelPointOf(handle, world.map(toLocal)).
 */
export function labelPointOnDrawing(handle: Pt, world: readonly Pt[], toLocal: (q: Pt) => Pt): Pt {
  if (wasm.inUse()) {
    const n = 2 + 2 * world.length;
    const a = (fastBufs[n] ??= new Float64Array(n));
    a[0] = handle.x;
    a[1] = handle.y;
    for (let k = 0; k < world.length; k++) {
      const q = toLocal(world[k]!);
      a[2 + 2 * k] = q.x;
      a[3 + 2 * k] = q.y;
    }
    if (wasm.fastInto(4102, a, LABEL_OUT) === 2) return { x: LABEL_OUT[0]!, y: LABEL_OUT[1]! };
  }
  return labelPointOf(handle, world.map(toLocal));
}
