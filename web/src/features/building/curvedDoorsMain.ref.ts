// FROZEN REFERENCE, for curvedJoinsRoute.check.ts only: main's curvedDoors.ts at 201019c39 (before the door pose and the spot
// were routed through building.wasm's ops 3105 and 3106), copied as it was. Not imported by the app.

import type { Pt } from "@rodeo.build/vwx";
import type { Frame } from "@rodeo.build/building/curvedJoinsShapes";
import { frameOf, toLocal, toWorld } from "./curvedDoors.ts";
import { along, pointAt, tangentAt, type Ready } from "./kinds/curvedWall.ts";

export function poseAt(wall: Frame, r: Ready, a: number, flipped: boolean, mid: number): { origin: Pt; turn: number } {
  const s0 = a - (flipped ? -1 : 1) * mid;
  const local = pointAt(r, r.arc.r, s0);
  const tl = tangentAt(r, s0);
  return { origin: toWorld(wall, local), turn: wall.t + Math.atan2(tl.y, tl.x) + (flipped ? Math.PI : 0) };
}

/** Whether a door turned `turn` (radians, in the drawing) faces the other way from the wall's tangent at `s` (flipped). */
export function flippedAt(wall: Frame, r: Ready, s: number, turn: number): boolean {
  const tl = tangentAt(r, s);
  return Math.cos(turn - wall.t - Math.atan2(tl.y, tl.x)) < 0;
}

export function spotOf(c: { o: { insertion?: { x: number; y: number } | null; turned?: number | null }; r: Ready }, at: Pt, op: { mid: number }): { s0: number; pose: { origin: Pt; turn: number } } {
  const wall = frameOf(c.o as never);
  const local = toLocal(wall, at);
  const s0 = along(c.r, local);
  // the side clicked is the side it opens to: the right of the wall's way of travel is the flipped side
  const tl = tangentAt(c.r, s0);
  const q = pointAt(c.r, c.r.arc.r, s0);
  const flipped = tl.x * (local.y - q.y) - tl.y * (local.x - q.x) < 0;
  // the opening's middle is at the click: the door's origin lies half-way back along the arc from it, by the opening's own offset
  return { s0, pose: poseAt(wall, c.r, s0, flipped, op.mid) };
}
