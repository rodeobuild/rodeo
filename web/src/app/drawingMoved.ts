// What a drawing keeps by position outside its records (its place on the map and the Earth, saved views, working planes) goes
// with its objects when every one of them moves (Center Drawing on Internal Origin), and back when that is undone. No DOM.

import { drawingToGeo, geoToDrawing, type Georef, georefThrough } from "@rodeo.build/site/geoShapes";
import type { EditSession } from "@rodeo.build/vwx";

/** Moves what the open drawing keeps by (dx, dy) mm. */
type Follower = (dx: number, dy: number) => void;

const followers = new Set<Follower>();
/** mm */
const KM = 1e6;

/** `fn` is told of every move of the whole drawing. */
export function onDrawingMoved(fn: Follower): void {
  followers.add(fn);
}

/** The georeferencing of a drawing whose objects moved by (dx, dy) mm, each still at its place on the Earth: the origin is where the point (-dx, -dy) was. */
export function georefMoved(g: Georef, dx: number, dy: number): Georef {
  const to = georefThrough(g, { x: 0, y: 0 }, drawingToGeo(g, { x: -dx, y: -dy }));
  if (g.system !== "local") return to;
  // a local system's meridian goes with the origin, and true north turns with it: by what a point 1 km up the drawing would be out
  const up = geoToDrawing(to, drawingToGeo(g, { x: -dx, y: KM - dy }));
  return { ...to, north: to.north - (Math.atan2(up.x, up.y) * 180) / Math.PI };
}

/** Every object of `s`, the open drawing (`open` says whether it still is), has just moved by (dx, dy) mm in its last undo step. */
export function drawingMoved(s: EditSession, dx: number, dy: number, open: () => boolean): void {
  const tell = (k: 1 | -1): void => {
    for (const fn of followers) fn(k * dx, k * dy);
  };
  const step = s.recordedSteps;
  let moved = true;
  tell(1);
  const stop = s.onChange((e) => {
    if (!open()) return;
    if (e.origin !== "undo" && e.origin !== "redo") {
      // an edit made with the move undone: it can't come back
      if (!moved) stop();
      return;
    }
    const now = !s.isUndone(step);
    if (now === moved) return;
    moved = now;
    tell(now ? 1 : -1);
  });
}
