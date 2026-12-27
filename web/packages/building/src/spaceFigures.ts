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

/**
 * A room's figures from its ring (spaces.ts's figuresOf): building.wasm's fast lane (op 4101), else its general call (op 4101), else roomFiguresTs.
 * `islands` (free-standing wall runs and columns in the room) come off its area; its perimeter and sides stay the outline's.
 */
export function roomFigures(ring: readonly Pt[], islands: readonly (readonly Pt[])[] = []): RoomFigures {
  const f = roomFiguresOutline(ring);
  if (!islands.length) return f;
  return { ...f, area: f.area - islands.reduce((a, r) => a + ringAreaTs(r), 0) };
}

function roomFiguresOutline(ring: readonly Pt[]): RoomFigures {
  if (wasm.fastInto(4101, ringIn(ring, 0), FIGURES_OUT) === 4) return { area: FIGURES_OUT[0]!, perimeter: FIGURES_OUT[1]!, length: FIGURES_OUT[2]!, width: FIGURES_OUT[3]! };
  const out = wasm.call(4101, [flatRing(ring)]);
  return out === NO_WASM ? roomFiguresTs(ring) : (out as RoomFigures);
}

/**
 * labelPoint's TypeScript body: the handle when it is set and lies in the room, else the room's centroid when that lies in
 * it, else the most open spot inside (openSpotTs). An L or U room's centroid can lie outside it.
 */
export function labelPointTs(handle: Pt, ring: readonly Pt[]): Pt {
  if ((handle.x !== 0 || handle.y !== 0) && insideRingTs(handle, ring)) return handle;
  const c = centroidOfTs(ring);
  return insideRingTs(c, ring) || ring.length < 3 ? c : openSpotTs(ring, c);
}

/** Grid cells across the ring's larger side for the most open spot search. */
const OPEN_STEPS = 64;

/**
 * The inside point furthest from the ring's edges, found on a grid of OPEN_STEPS cells across its box (cell centres). The
 * same arithmetic as open_spot in rust/src/space_figures.rs, so the two agree to the bit. `fallback` when no grid point lies in.
 */
export function openSpotTs(ring: readonly Pt[], fallback: Pt): Pt {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const side = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0);
  const step = side / OPEN_STEPS;
  let best = fallback;
  let bestD = -1;
  for (let i = 0; i < OPEN_STEPS; i++) {
    for (let j = 0; j < OPEN_STEPS; j++) {
      const p = { x: x0 + (i + 0.5) * step, y: y0 + (j + 0.5) * step };
      if (!insideRingTs(p, ring)) continue;
      const d = clearanceTs(p, ring);
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best;
}

/**
 * Where a new Space's label goes: its boundary's centroid, or the most open spot when a piece standing in the room
 * (`islands`) covers that. The grid is openSpotTs's; this one is only looked for in a room with islands.
 */
export function labelSpot(ring: readonly Pt[], islands: readonly (readonly Pt[])[]): Pt {
  const c = centroidOfTs(ring);
  if (!islands.some((r) => insideRingTs(c, r))) return c;
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const step = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0) / OPEN_STEPS;
  let best = c;
  let bestD = -1;
  for (let i = 0; i < OPEN_STEPS; i++) {
    for (let j = 0; j < OPEN_STEPS; j++) {
      const p = { x: x0 + (i + 0.5) * step, y: y0 + (j + 0.5) * step };
      if (!insideRingTs(p, ring) || islands.some((r) => insideRingTs(p, r))) continue;
      const d = islands.reduce((least, r) => Math.min(least, clearanceTs(p, r)), clearanceTs(p, ring));
      if (d > bestD) {
        bestD = d;
        best = p;
      }
    }
  }
  return best;
}

/** The distance from `p` to the nearest edge of `ring`: each edge's nearest point, by the same arithmetic as the Rust. */
export function clearanceTs(p: Pt, ring: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy;
    const t = l2 > 0 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    const qx = p.x - (a.x + t * dx);
    const qy = p.y - (a.y + t * dy);
    best = Math.min(best, Math.sqrt(qx * qx + qy * qy));
  }
  return best;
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
