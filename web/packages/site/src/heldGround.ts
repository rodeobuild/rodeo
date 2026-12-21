// Held ground: a surface's ground kept in site.wasm between calls (rust/src/held_ground.rs, module 29, ops 2900 to 2902), so a
// query sends only its places, not the surface's points and triangles again. Holding is lazy: nothing is kept until a query
// asks by key. A module that does not hold a key answers -1; then the surface is held again and asked once more. A
// surface's key is never reused, so a module that lost a ground can only say "not held". Each key is dropped when its
// surface is dropped (dropHeldGround, from the editor's terrain memo) or, as a safety net, when the surface is collected.
// heightsAtHeld answers heightsAt (siteModelShapes.ts) to the bit, and falls back to it when the module cannot answer.

import type { Pt } from "@rodeo.build/vwx";
import { NO_WASM } from "@rodeo.build/format";
import { heightsAt, flatPts3, type Surface } from "./siteModelShapes.ts";
import { wasm } from "./wasm.ts";

const HOLD_OP = 2900;
const HEIGHTS_OP = 2901;
const DROP_OP = 2902;

let nextKey = 1;

/** A key for one surface's held ground: one per surface, never reused. */
export function newHeldGroundKey(): number {
  return nextKey++;
}

/** The key each surface was given, while it is held. */
const keyOf = new WeakMap<Surface, number>();

/** Drops a collected surface's ground in the module (a key dropped twice does nothing: the module keeps nothing under it). */
const registry = new FinalizationRegistry<number>((key) => {
  wasm.call(DROP_OP, [key]);
});

/** The places as one Float64Array of x and y, in order. */
function placesOf(pts: readonly Pt[]): Float64Array {
  const out = new Float64Array(pts.length * 2);
  for (let i = 0; i < pts.length; i++) {
    out[2 * i] = pts[i].x;
    out[2 * i + 1] = pts[i].y;
  }
  return out;
}

/**
 * heightsAt for a surface whose ground the module holds: each place's height, null off the surface's edge. The surface is
 * held on its first query, and held again when the module no longer holds it. NO_WASM is never returned: the TypeScript
 * (heightsAt) answers when the module is not in use or cannot answer.
 */
export function heightsAtHeld(surface: Surface, pts: readonly Pt[]): (number | null)[] {
  let key = keyOf.get(surface);
  if (key === undefined) {
    key = newHeldGroundKey();
    keyOf.set(surface, key);
    registry.register(surface, key);
  }
  const places = placesOf(pts);
  let out = wasm.call(HEIGHTS_OP, [key, places]);
  if (typeof out === "number") {
    // not held: hold it (from the surface's own arrays) and ask once more
    if (wasm.call(HOLD_OP, [key, flatPts3(surface.points), surface.triangles]) === NO_WASM) return heightsAt(surface, pts);
    out = wasm.call(HEIGHTS_OP, [key, places]);
  }
  return out !== NO_WASM && typeof out !== "number" ? (out as (number | null)[]) : heightsAt(surface, pts);
}

/**
 * Asks a held form (module 29, ops 2903 and 2904: limitsAround and sectionProfile read the ground kept under the surface's
 * key) with the surface's key first and `rest` after it. The surface is held here when the module does not hold it yet,
 * and asked once more. NO_WASM when the module cannot answer (the caller's TypeScript body does).
 */
export function askHeld(surface: Surface, op: number, rest: unknown[]): unknown {
  let key = keyOf.get(surface);
  if (key === undefined) {
    key = newHeldGroundKey();
    keyOf.set(surface, key);
    registry.register(surface, key);
  }
  let out = wasm.call(op, [key, ...rest]);
  if (out === -1) {
    if (wasm.call(HOLD_OP, [key, flatPts3(surface.points), surface.triangles]) === NO_WASM) return NO_WASM;
    out = wasm.call(op, [key, ...rest]);
  }
  return out;
}

/** Lets the module drop a surface's held ground, when the editor no longer uses the surface (its key goes with it). */
export function dropHeldGround(surface: Surface): void {
  const key = keyOf.get(surface);
  if (key === undefined) return;
  keyOf.delete(surface);
  wasm.call(DROP_OP, [key]);
}
